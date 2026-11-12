import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { PluginsFile } from '@mishu/protocol'
import type { Grants, PluginsFile as PluginsFileData, PluginView } from '@mishu/protocol'
import { failingPlugin, localPlugin } from './folder.ts'
import { PluginHost, PluginOpError } from './host.ts'
import type { BootReport, BuiltinPlugin, BuiltinRegistry, StopOptions } from './host.ts'
import { readPluginManifest } from './manifest.ts'

export interface PluginManagerOptions {
  readonly dataDir: string
  readonly builtins: BuiltinRegistry
  readonly caps?: Grants
  readonly safeMode?: boolean
  readonly applyTimeoutMs?: number
}

export interface PluginsList {
  readonly plugins: readonly PluginView[]
  readonly configError?: string
  readonly warnings: readonly string[]
}

interface Local {
  readonly name: string
  readonly path: string
  readonly addedAt: string
  grants?: Grants
}

type Read = { readonly kind: 'ok'; readonly name: string; readonly plugin: BuiltinPlugin; readonly grants?: Grants } | { readonly kind: 'bad'; readonly message: string }

type Stored = { readonly kind: 'ok'; readonly file: PluginsFileData } | { readonly kind: 'unreadable'; readonly message: string }

async function readStored(path: string): Promise<Stored> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { kind: 'ok', file: { version: 1, disabled: [], local: [] } }
    return { kind: 'unreadable', message: error instanceof Error ? error.message : String(error) }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { kind: 'unreadable', message: 'not valid JSON' }
  }
  const parsed = PluginsFile.safeParse(json)
  if (parsed.success) return { kind: 'ok', file: parsed.data }
  const [issue] = parsed.error.issues
  return { kind: 'unreadable', message: `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid'}` }
}

// Reads a folder's manifest into a plugin the host can start. The entry is imported at start, not here, so a broken entry shows as a failed plugin and a retry sees the fixed file.
async function readFolder(dir: string, caps: Grants): Promise<Read> {
  const manifest = await readPluginManifest(dir, caps)
  if (manifest.kind === 'not-bundle') return { kind: 'bad', message: `${dir} has no package.json with a "mishu" key` }
  if (manifest.kind === 'invalid-manifest') return { kind: 'bad', message: `invalid manifest at ${manifest.path}: ${manifest.message}` }
  const { name, exports, mishu } = manifest.manifest
  if (exports?.['.'] === undefined) return { kind: 'bad', message: `${name} has no host entry (no "." export), so there is nothing to run on the server` }
  return { kind: 'ok', name, plugin: localPlugin(dir, manifest.manifest), ...(mishu.grants === undefined ? {} : { grants: mishu.grants }) }
}

export class PluginManager {
  readonly host: PluginHost
  readonly #file: string
  readonly #caps: Grants
  readonly #denied: Set<string>
  readonly #locals = new Map<string, Local>()
  readonly #warnings: string[]
  readonly #builtinNames: ReadonlySet<string>
  readonly #configError: string | undefined

  private constructor(args: {
    file: string
    caps: Grants
    host: PluginHost
    denied: Set<string>
    locals: Local[]
    warnings: string[]
    builtinNames: ReadonlySet<string>
    configError: string | undefined
  }) {
    this.host = args.host
    this.#file = args.file
    this.#caps = args.caps
    this.#denied = args.denied
    this.#warnings = args.warnings
    this.#builtinNames = args.builtinNames
    this.#configError = args.configError
    for (const local of args.locals) this.#locals.set(local.name, local)
  }

  static async open(options: PluginManagerOptions): Promise<PluginManager> {
    const file = join(options.dataDir, 'plugins.json')
    const caps = options.caps ?? {}
    const stored = await readStored(file)
    const saved = stored.kind === 'ok' ? stored.file : { version: 1 as const, disabled: [], local: [] }
    const warnings: string[] = []
    const registry: Record<string, BuiltinPlugin> = { ...options.builtins }
    const locals: Local[] = []
    for (const record of saved.local) {
      if (record.name in registry) {
        warnings.push(`the local plugin ${record.name} (${record.path}) was not loaded because a plugin of that name is built in`)
        continue
      }
      const read = await readFolder(record.path, caps)
      registry[record.name] = read.kind === 'ok' ? read.plugin : failingPlugin(read.message)
      locals.push({ ...record, ...(read.kind === 'ok' && read.grants ? { grants: read.grants } : {}) })
    }
    const host = new PluginHost({
      builtins: registry,
      disabled: saved.disabled,
      configUnreadable: stored.kind === 'unreadable',
      ...(options.safeMode === undefined ? {} : { safeMode: options.safeMode }),
      ...(options.applyTimeoutMs === undefined ? {} : { applyTimeoutMs: options.applyTimeoutMs }),
    })
    return new PluginManager({
      file,
      caps,
      host,
      denied: new Set(saved.disabled),
      locals,
      warnings,
      builtinNames: new Set(Object.keys(options.builtins)),
      configError: stored.kind === 'unreadable' ? stored.message : undefined,
    })
  }

  boot(): Promise<BootReport> {
    return this.host.boot()
  }

  dispose(): Promise<void> {
    return this.host.dispose()
  }

  list(): PluginsList {
    const plugins = this.host.list().map((info): PluginView => {
      const local = this.#locals.get(info.name)
      const { status } = info
      return {
        name: info.name,
        source: local ? 'local' : 'builtin',
        ...(local ? { path: local.path } : {}),
        ...(info.version === undefined ? {} : { version: info.version }),
        ...(info.description === undefined ? {} : { description: info.description }),
        essential: info.essential,
        state: status.state,
        ...(status.state === 'failed' ? { error: status.error } : {}),
        ...(status.state === 'disabled' ? { disabledReason: status.reason } : {}),
        provides: [...info.provides],
        injects: [...info.injects],
        dependents: [...info.dependents],
        ...(local?.grants ? { grants: local.grants } : {}),
      }
    })
    return { plugins, ...(this.#configError === undefined ? {} : { configError: this.#configError }), warnings: this.#warnings }
  }

  async enable(name: string, options: StopOptions = {}): Promise<PluginView> {
    this.#writable()
    await this.host.enable(name, { ...options, ...(await this.#fresh(name)) })
    this.#denied.delete(name)
    await this.#save()
    return this.#view(name)
  }

  async disable(name: string, options: StopOptions = {}): Promise<PluginView> {
    this.#writable()
    await this.host.disable(name, options)
    this.#denied.add(name)
    await this.#save()
    return this.#view(name)
  }

  async retry(name: string, options: StopOptions = {}): Promise<PluginView> {
    this.#writable()
    await this.host.retry(name, { ...options, ...(await this.#fresh(name)) })
    return this.#view(name)
  }

  async add(path: string): Promise<PluginView> {
    this.#writable()
    const dir = resolve(path)
    const read = await readFolder(dir, this.#caps)
    if (read.kind === 'bad') throw new PluginOpError('invalid-folder', read.message)
    const taken = this.#locals.get(read.name)
    if (taken || this.#builtinNames.has(read.name)) {
      throw new PluginOpError('duplicate-name', taken ? `${read.name} is already added from ${taken.path}` : `${read.name} is the name of a built-in plugin`)
    }
    await this.host.add(read.name, read.plugin)
    this.#locals.set(read.name, { name: read.name, path: dir, addedAt: new Date().toISOString(), ...(read.grants ? { grants: read.grants } : {}) })
    this.#denied.delete(read.name)
    await this.#save()
    return this.#view(read.name)
  }

  async remove(name: string, options: StopOptions = {}): Promise<void> {
    this.#writable()
    if (!this.#locals.has(name)) {
      if (this.host.status(name) === undefined) throw new PluginOpError('unknown-plugin', `no plugin named ${name}`)
      throw new PluginOpError('not-removable', `${name} is built in and cannot be removed; disable it instead`)
    }
    await this.host.remove(name, options)
    this.#locals.delete(name)
    this.#denied.delete(name)
    await this.#save()
  }

  #writable(): void {
    if (this.#configError !== undefined) {
      throw new PluginOpError('config-unreadable', `${this.#file} is unreadable (${this.#configError}); fix or delete it and restart Mishu`)
    }
  }

  // A local plugin is read again before it starts, so a retry or enable sees the manifest and entry as they are now.
  async #fresh(name: string): Promise<{ plugin?: BuiltinPlugin }> {
    const local = this.#locals.get(name)
    if (!local) return {}
    const read = await readFolder(local.path, this.#caps)
    if (read.kind === 'ok') {
      if (read.grants) local.grants = read.grants
      else delete local.grants
      return { plugin: read.plugin }
    }
    return { plugin: failingPlugin(read.message) }
  }

  #view(name: string): PluginView {
    const view = this.list().plugins.find((plugin) => plugin.name === name)
    if (!view) throw new PluginOpError('unknown-plugin', `no plugin named ${name}`)
    return view
  }

  async #save(): Promise<void> {
    const file: PluginsFileData = {
      version: 1,
      disabled: [...this.#denied].sort(),
      local: [...this.#locals.values()].map(({ name, path, addedAt }) => ({ name, path, addedAt })),
    }
    await mkdir(join(this.#file, '..'), { recursive: true })
    await writeFile(`${this.#file}.tmp`, `${JSON.stringify(file, null, 2)}\n`)
    await rename(`${this.#file}.tmp`, this.#file)
  }
}
