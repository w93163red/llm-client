import { spawn } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import type { AgentInstall } from '@mishu/protocol'
import { z } from 'zod'
import { withNpmrcProxy } from './npmrc-proxy.ts'

export interface ManagedPackage {
  readonly name: string
  readonly version: string
  readonly cli?: { readonly command: string; readonly env: string }
}

export interface InstallerOptions {
  readonly agentsDir: string
  readonly cacheDir: string
  readonly bun: string
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs?: number
}

export interface Resolved {
  readonly script: string
  readonly env: Readonly<Record<string, string>>
}

const Marker = z.object({ package: z.string(), version: z.string(), bundledCli: z.boolean() })
const PackageJson = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]).optional() })

// Cache entries of the versions that installed with npm; the folder is Mishu's own, so a successful bun install clears them.
// bun reads BUN_INSTALL_CACHE_DIR before --cache-dir, so the private cache is set through the variable, which overrides the user's own.
const LEFT_BY_NPM = ['npm', 'blank-user-npmrc', 'blank-global-npmrc']

const TAIL = 600
const DEFAULT_TIMEOUT_MS = 10 * 60_000

const DEFAULT_CLI_DIRS = ['.local/bin', '.claude/local', '.bun/bin', '.npm-global/bin']
const SYSTEM_CLI_DIRS = ['/opt/homebrew/bin', '/usr/local/bin']

// A Finder-launched app inherits only /usr/bin:/bin:/usr/sbin:/sbin.
export function withUserCliDirs(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const configured = env['MISHU_EXTRA_PATH_DIRS']
  const extra = configured === undefined ? [...DEFAULT_CLI_DIRS.map((dir) => join(home, dir)), ...SYSTEM_CLI_DIRS] : configured.split(delimiter).filter((dir) => dir !== '')
  const path = [...(env['PATH'] ?? '').split(delimiter).filter((dir) => dir !== ''), ...extra].join(delimiter)
  return { ...env, PATH: path }
}

export function findOnPath(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const candidates = isAbsolute(command) || command.includes('/') ? [command] : (env['PATH'] ?? '').split(delimiter).filter((dir) => dir !== '').map((dir) => join(dir, command))
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      continue
    }
  }
  return undefined
}

function binScript(prefix: string, pkg: ManagedPackage): string | undefined {
  const root = join(prefix, 'node_modules', pkg.name)
  try {
    const { bin } = PackageJson.parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')))
    const relative = typeof bin === 'string' ? bin : Object.values(bin ?? {})[0]
    if (relative === undefined) return undefined
    const script = join(root, relative)
    accessSync(script, constants.R_OK)
    return script
  } catch {
    return undefined
  }
}

export class AgentInstaller {
  readonly #options: InstallerOptions
  readonly #states = new Map<string, AgentInstall>()
  readonly #running = new Map<string, Promise<void>>()

  constructor(options: InstallerOptions) {
    this.#options = options
  }

  #prefix(id: string, pkg: ManagedPackage): string {
    return join(this.#options.agentsDir, id, pkg.version)
  }

  resolve(id: string, pkg: ManagedPackage): Resolved | undefined {
    const prefix = this.#prefix(id, pkg)
    let marker: z.infer<typeof Marker>
    try {
      marker = Marker.parse(JSON.parse(readFileSync(join(prefix, '.mishu-install.json'), 'utf8')))
    } catch {
      return undefined
    }
    const script = binScript(prefix, pkg)
    if (script === undefined) return undefined
    const cli = pkg.cli ? findOnPath(pkg.cli.command, this.#options.env) : undefined
    if (!marker.bundledCli && cli === undefined) return undefined
    return { script, env: pkg.cli && cli ? { [pkg.cli.env]: cli } : {} }
  }

  state(id: string, pkg: ManagedPackage): AgentInstall {
    const live = this.#states.get(id)
    if (live?.state === 'installing' || live?.state === 'failed') return live
    return this.resolve(id, pkg) ? { state: 'ready' } : { state: 'missing' }
  }

  start(id: string, pkg: ManagedPackage): void {
    if (this.#running.has(id)) return
    this.#states.set(id, { state: 'installing', progress: 'Starting bun' })
    const done = this.#install(id, pkg)
      .then(() => {
        this.#states.delete(id)
      })
      .catch((error: unknown) => {
        this.#states.set(id, { state: 'failed', error: error instanceof Error ? error.message : String(error) })
      })
      .finally(() => {
        this.#running.delete(id)
      })
    this.#running.set(id, done)
  }

  settled(id: string): Promise<void> {
    return this.#running.get(id) ?? Promise.resolve()
  }

  async #install(id: string, pkg: ManagedPackage): Promise<void> {
    const { agentsDir, cacheDir } = this.#options
    const final = this.#prefix(id, pkg)
    const partial = `${final}.partial`
    const cli = pkg.cli ? findOnPath(pkg.cli.command, this.#options.env) : undefined
    await rm(partial, { recursive: true, force: true })
    await mkdir(partial, { recursive: true })
    await writeFile(join(partial, 'package.json'), '{"private":true}')
    const args = [
      'add',
      '--cwd', partial,
      '--linker', 'hoisted',
      '--ignore-scripts', '--no-progress',
      ...(cli ? ['--omit=optional'] : []),
      `${pkg.name}@${pkg.version}`,
    ]
    const lines = await this.#runBun(id, args, partial, pkg.cli && cli ? `Installing ${pkg.name}@${pkg.version} (using your ${pkg.cli.command})` : `Installing ${pkg.name}@${pkg.version}`)
    if (binScript(partial, pkg) === undefined) throw new Error(`bun finished but ${pkg.name} has no runnable bin\n${lines}`)
    await writeFile(join(partial, '.mishu-install.json'), JSON.stringify({ package: pkg.name, version: pkg.version, bundledCli: cli === undefined } satisfies z.infer<typeof Marker>))
    await mkdir(join(agentsDir, id), { recursive: true })
    await rm(final, { recursive: true, force: true })
    await rename(partial, final)
    await Promise.all(LEFT_BY_NPM.map((name) => rm(join(cacheDir, name), { recursive: true, force: true })))
  }

  #runBun(id: string, args: readonly string[], cwd: string, title: string): Promise<string> {
    const { bun, cacheDir, env, timeoutMs = DEFAULT_TIMEOUT_MS } = this.#options
    return new Promise((resolve, reject) => {
      const child = spawn(bun, args, { cwd, env: { ...withNpmrcProxy(env, env['HOME'] || homedir()), BUN_INSTALL_CACHE_DIR: join(cacheDir, 'bun') }, stdio: ['ignore', 'pipe', 'pipe'] })
      let tail = ''
      const onData = (chunk: Buffer): void => {
        tail = (tail + chunk.toString()).slice(-TAIL * 4)
        const last = tail.trimEnd().split('\n').at(-1)?.trim()
        if (last) this.#states.set(id, { state: 'installing', progress: `${title}: ${last.slice(0, 200)}` })
      }
      child.stdout.on('data', onData)
      child.stderr.on('data', onData)
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
      }, timeoutMs)
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(new Error(`could not start bun: ${error.message}`))
      })
      child.once('exit', (code, signal) => {
        clearTimeout(timer)
        if (code === 0) resolve(tail.slice(-TAIL))
        else reject(new Error(`bun add failed (${signal ?? `exit ${String(code)}`})\n${tail.slice(-TAIL).trim()}`))
      })
    })
  }
}
