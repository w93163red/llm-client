import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { messageOf, PluginsFile } from '@mishu/protocol'
import type { CrashLoop, Grants, PluginsFile as PluginsFileData, PluginsResponse, PluginView } from '@mishu/protocol'
import { failingPlugin, localPlugin } from './folder.ts'
import { PluginHost, PluginOpError } from './host.ts'
import type { BootReport, BuiltinPlugin, BuiltinRegistry, StartOptions, StopOptions } from './host.ts'
import { readPluginManifest } from './manifest.ts'

export interface PluginManagerOptions {
  readonly dataDir: string
  readonly builtins: BuiltinRegistry
  readonly applyTimeoutMs?: number
  readonly safeMode?: boolean
  readonly crashLoop?: CrashLoop
}

type Confirmations = Pick<StartOptions, 'cascade' | 'confirmHung'>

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
    return { kind: 'unreadable', message: messageOf(error) }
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

async function readFolderManifest(dir: string, caps: Grants): Promise<Read> {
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
  readonly #crashLoop: CrashLoop | undefined
  readonly #listeners = new Set<() => void>()

  private constructor(args: {
    file: string
    caps: Grants
    host: PluginHost
    denied: Set<string>
    locals: Local[]
    warnings: string[]
    builtinNames: ReadonlySet<string>
    configError: string | undefined
    crashLoop: CrashLoop | undefined
  }) {
    this.host = args.host
    this.#file = args.file
    this.#caps = args.caps
    this.#denied = args.denied
    this.#warnings = args.warnings
    this.#builtinNames = args.builtinNames
    this.#configError = args.configError
    this.#crashLoop = args.crashLoop
    for (const local of args.locals) this.#locals.set(local.name, local)
    this.host.subscribe(() => { this.#notify() })
    this.host.slots.subscribe(() => { this.#notify() })
  }

  static async open(options: PluginManagerOptions): Promise<PluginManager> {
    const file = join(options.dataDir, 'plugins.json')
    const caps: Grants = {}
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
      const read = await readFolderManifest(record.path, caps)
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
      crashLoop: options.crashLoop,
    })
  }

  boot(): Promise<BootReport> {
    return this.host.boot()
  }

  dispose(): Promise<void> {
    return this.host.dispose()
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  setSafeMode(on: boolean): Promise<void> {
    return this.#changing(async () => {
      await (on ? this.host.enterSafeMode() : this.host.leaveSafeMode())
    })
  }

  list(): PluginsResponse {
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
        hungAttempts: info.hungAttempts,
        ...(local?.grants ? { grants: local.grants } : {}),
      }
    })
    return {
      plugins,
      safeMode: this.host.safeMode,
      ...(this.#crashLoop === undefined || this.host.safeMode ? {} : { crashLoop: this.#crashLoop }),
      ...(this.#configError === undefined ? {} : { configError: this.#configError }),
      warnings: [...this.#warnings],
    }
  }

  enable(name: string, options: Confirmations = {}): Promise<PluginView> {
    return this.#changing(async () => {
      this.#writable()
      await this.host.enable(name, { ...options, ...(await this.#rereadLocal(name)) })
      this.#denied.delete(name)
      await this.#save()
      return this.#view(name)
    })
  }

  disable(name: string, options: StopOptions = {}): Promise<PluginView> {
    return this.#changing(async () => {
      this.#writable()
      await this.host.disable(name, options)
      this.#denied.add(name)
      await this.#save()
      return this.#view(name)
    })
  }

  retry(name: string, options: Confirmations = {}): Promise<PluginView> {
    return this.#changing(async () => {
      this.#writable()
      await this.host.retry(name, { ...options, ...(await this.#rereadLocal(name)) })
      return this.#view(name)
    })
  }

  add(path: string): Promise<PluginView> {
    return this.#changing(async () => {
      this.#writable()
      const dir = resolve(path)
      const read = await readFolderManifest(dir, this.#caps)
      if (read.kind === 'bad') throw new PluginOpError('invalid-folder', read.message)
      const taken = this.#locals.get(read.name)
      if (taken || this.#builtinNames.has(read.name)) {
        throw new PluginOpError('duplicate-name', taken ? `${read.name} is already added from ${taken.path}` : `${read.name} is the name of a built-in plugin`)
      }
      this.#locals.set(read.name, { name: read.name, path: dir, addedAt: new Date().toISOString(), ...(read.grants ? { grants: read.grants } : {}) })
      try {
        await this.host.add(read.name, read.plugin)
      } catch (error) {
        this.#locals.delete(read.name)
        throw error
      }
      this.#denied.delete(read.name)
      await this.#save()
      return this.#view(read.name)
    })
  }

  remove(name: string, options: StopOptions = {}): Promise<void> {
    return this.#changing(async () => {
      this.#writable()
      if (!this.#locals.has(name)) {
        if (this.host.status(name) === undefined) throw new PluginOpError('unknown-plugin', `no plugin named ${name}`)
        throw new PluginOpError('not-removable', `${name} is built in and cannot be removed; disable it instead`)
      }
      await this.host.remove(name, options)
      this.#locals.delete(name)
      this.#denied.delete(name)
      await this.#save()
    })
  }

  async #changing<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await task()
    } finally {
      this.#notify()
    }
  }

  #notify(): void {
    for (const listener of this.#listeners) listener()
  }

  #writable(): void {
    if (this.#configError !== undefined) {
      throw new PluginOpError('config-unreadable', `${this.#file} is unreadable (${this.#configError}); fix or delete it and restart Mishu`)
    }
  }

  async #rereadLocal(name: string): Promise<{ plugin?: BuiltinPlugin }> {
    const local = this.#locals.get(name)
    if (!local) return {}
    const read = await readFolderManifest(local.path, this.#caps)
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
