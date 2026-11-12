import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { FAKE_AGENT_ENTRY } from '@mishu/acp-fake-agent'
import { AgentCapabilities, AgentId } from '@mishu/protocol'
import type { AgentInfo, AgentInstall, AgentRegistryEntry } from '@mishu/protocol'
import { z } from 'zod'
import { AgentInstaller, findOnPath, withUserCliDirs } from './installer.ts'
import type { ManagedPackage } from './installer.ts'

const CLAUDE_ENV_DROP = ['CLAUDECODE', 'CLAUDE_CODE_*']

const CLAUDE_ADAPTER: ManagedPackage = { name: '@agentclientprotocol/claude-agent-acp', version: '0.106.0', cli: { command: 'claude', env: 'CLAUDE_CODE_EXECUTABLE' } }
const CODEX_ADAPTER: ManagedPackage = { name: '@agentclientprotocol/codex-acp', version: '2.6.0', cli: { command: 'codex', env: 'CODEX_PATH' } }

function fakeAgentEntry(env: NodeJS.ProcessEnv): string {
  return env['MISHU_FAKE_AGENT_ENTRY'] || FAKE_AGENT_ENTRY
}

// The adapters Mishu installs itself when it runs as a packaged app (no npx there). Not for the codex slot that the fake Codex profile replaces.
export function managedPackages(env: NodeJS.ProcessEnv): Readonly<Record<string, ManagedPackage>> {
  return env['MISHU_DEV_FAKE_CODEX'] === '1' ? { claude: CLAUDE_ADAPTER } : { claude: CLAUDE_ADAPTER, codex: CODEX_ADAPTER }
}

export function builtinEntries(env: NodeJS.ProcessEnv, dataDir: string): AgentRegistryEntry[] {
  const entries: AgentRegistryEntry[] = [
    {
      id: 'claude',
      command: 'npx',
      args: ['-y', `${CLAUDE_ADAPTER.name}@${CLAUDE_ADAPTER.version}`],
      envDropPatterns: CLAUDE_ENV_DROP,
      strictMode: { via: 'session-mode', modeId: 'default' },
    },
    {
      id: 'codex',
      command: 'npx',
      args: ['-y', `${CODEX_ADAPTER.name}@${CODEX_ADAPTER.version}`],
      envDropPatterns: [],
      strictMode: { via: 'session-mode', modeId: 'read-only' },
    },
    { id: 'opencode', command: 'opencode', args: ['acp'], envDropPatterns: [], strictMode: { via: 'agent-config' } },
    { id: 'dsh', command: 'dsh', args: ['--profile', 'acp'], envDropPatterns: [], strictMode: { via: 'agent-config' } },
  ]
  if (env['MISHU_DEV_FAKE_AGENT'] === '1') {
    entries.push({
      id: 'fake',
      command: process.execPath,
      args: [fakeAgentEntry(env)],
      envDropPatterns: [],
      env: { MISHU_FAKE_AGENT_STATE_DIR: join(dataDir, 'fake-agent') },
      strictMode: { via: 'agent-config' },
    })
  }
  if (env['MISHU_DEV_FAKE_CODEX'] === '1') {
    const index = entries.findIndex((entry) => entry.id === 'codex')
    entries[index] = {
      ...(entries[index] as AgentRegistryEntry),
      command: process.execPath,
      args: [fakeAgentEntry(env)],
      env: { MISHU_FAKE_AGENT_STATE_DIR: join(dataDir, 'fake-agent'), MISHU_FAKE_PROFILE: 'codex' },
    }
  }
  return entries
}

const CapabilityCache = z.partialRecord(AgentId, AgentCapabilities)

export interface AgentRegistryOptions {
  readonly dataDir: string
  readonly env: NodeJS.ProcessEnv
}

export class AgentRegistry {
  readonly #entries: readonly AgentRegistryEntry[]
  readonly #env: NodeJS.ProcessEnv
  readonly #cachePath: string
  readonly #capabilities = new Map<AgentId, AgentCapabilities>()
  readonly #installer: AgentInstaller | undefined
  readonly #managed: Readonly<Record<string, ManagedPackage>>

  private constructor(options: AgentRegistryOptions) {
    this.#entries = builtinEntries(options.env, options.dataDir)
    this.#cachePath = join(options.dataDir, 'agent-capabilities.json')
    this.#managed = managedPackages(options.env)
    const { MISHU_AGENTS_DIR: agentsDir, MISHU_NPM_CLI: npmCli, MISHU_CACHE_DIR: cacheDir } = options.env
    if (agentsDir && npmCli && cacheDir) {
      this.#env = withUserCliDirs(options.env, homedir())
      this.#installer = new AgentInstaller({ agentsDir, cacheDir, npmCli, env: this.#env })
    } else {
      this.#env = options.env
    }
  }

  static async open(options: AgentRegistryOptions): Promise<AgentRegistry> {
    const registry = new AgentRegistry(options)
    const cached = await registry.#readCache()
    for (const [id, capabilities] of Object.entries(cached)) registry.#capabilities.set(AgentId.parse(id), capabilities)
    return registry
  }

  async #readCache(): Promise<z.infer<typeof CapabilityCache>> {
    try {
      return CapabilityCache.parse(JSON.parse(await readFile(this.#cachePath, 'utf8')))
    } catch {
      return {}
    }
  }

  #installed(id: AgentId): { pkg: ManagedPackage; installer: AgentInstaller } | undefined {
    const pkg = this.#managed[id]
    return pkg && this.#installer ? { pkg, installer: this.#installer } : undefined
  }

  get(id: AgentId): AgentRegistryEntry | undefined {
    const entry = this.#entries.find((e) => e.id === id)
    if (!entry) return undefined
    const managed = this.#installed(id)
    const resolved = managed?.installer.resolve(id, managed.pkg)
    const launch = resolved ? { ...entry, command: process.execPath, args: [resolved.script], env: { ...entry.env, ...resolved.env } } : entry
    const capabilities = this.#capabilities.get(id)
    return capabilities ? { ...launch, capabilities } : launch
  }

  isManaged(id: AgentId): boolean {
    return this.#installed(id) !== undefined
  }

  isInstalled(id: AgentId): Promise<boolean> {
    const entry = this.get(id)
    if (!entry) return Promise.resolve(false)
    const managed = this.#installed(id)
    if (managed) return Promise.resolve(managed.installer.resolve(id, managed.pkg) !== undefined)
    return Promise.resolve(findOnPath(entry.command, this.#env) !== undefined)
  }

  async list(): Promise<AgentInfo[]> {
    return Promise.all(
      this.#entries.map(async (entry) => {
        const withCapabilities = this.get(entry.id) ?? entry
        const managed = this.#installed(entry.id)
        return {
          ...withCapabilities,
          installed: await this.isInstalled(entry.id),
          ...(managed ? { install: managed.installer.state(entry.id, managed.pkg) } : {}),
        }
      }),
    )
  }

  // Starts the install and returns at once; poll list() for progress. Throws for an agent Mishu does not install.
  install(id: AgentId): AgentInstall {
    const managed = this.#installed(id)
    if (!managed) throw new AgentNotManagedError(id, this.#entries.some((entry) => entry.id === id))
    managed.installer.start(id, managed.pkg)
    return managed.installer.state(id, managed.pkg)
  }

  settled(id: AgentId): Promise<void> {
    return this.#installer?.settled(id) ?? Promise.resolve()
  }

  async recordCapabilities(id: AgentId, capabilities: AgentCapabilities): Promise<void> {
    this.#capabilities.set(id, capabilities)
    await writeFile(this.#cachePath, JSON.stringify(Object.fromEntries(this.#capabilities)))
  }

  childEnv(entry: AgentRegistryEntry): NodeJS.ProcessEnv {
    const kept: NodeJS.ProcessEnv = {}
    for (const [name, value] of Object.entries(this.#env)) {
      const dropped = entry.envDropPatterns.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern))
      if (!dropped) kept[name] = value
    }
    return { ...kept, ...entry.env }
  }
}

export class AgentNotManagedError extends Error {
  readonly known: boolean

  constructor(id: string, known: boolean) {
    super(known ? `${id} is not installed by Mishu; install its command yourself` : `unknown agent ${id}`)
    this.name = 'AgentNotManagedError'
    this.known = known
  }
}
