import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { FAKE_AGENT_ENTRY } from '@mishu/acp-fake-agent'
import { PI_AGENT_ENTRY } from '@mishu/pi-agent'
import { AgentCapabilities, AgentId } from '@mishu/protocol'
import type { AgentInfo, AgentInstall, AgentRegistryEntry } from '@mishu/protocol'
import { z } from 'zod'
import { AgentInstaller, findOnPath, withUserCliDirs } from './installer.ts'
import type { ManagedPackage } from './installer.ts'

const SERVER_SECRETS = ['MISHU_PASSWORD', 'MISHU_HASHED_PASSWORD']

const CLAUDE_ENV_DROP = ['CLAUDECODE', 'CLAUDE_CODE_*', 'CLAUDE_SKILL_REVIEW']

const CLAUDE_ADAPTER: ManagedPackage = { name: '@agentclientprotocol/claude-agent-acp', version: '0.106.0', cli: { command: 'claude', env: 'CLAUDE_CODE_EXECUTABLE' } }
const CODEX_ADAPTER: ManagedPackage = { name: '@agentclientprotocol/codex-acp', version: '2.6.0', cli: { command: 'codex', env: 'CODEX_PATH' } }

export const FORKS_AT_MESSAGE: ReadonlySet<AgentId> = new Set<AgentId>(['claude', 'codex', 'pi', 'fake'])

export const KEEPS_COMMANDS_AFTER_CANCEL: ReadonlySet<AgentId> = new Set<AgentId>(['codex'])

function fakeAgentEntry(env: NodeJS.ProcessEnv): string {
  return env['MISHU_FAKE_AGENT_ENTRY'] || FAKE_AGENT_ENTRY
}

function piAgentEntry(env: NodeJS.ProcessEnv): string {
  return env['MISHU_PI_AGENT_ENTRY'] || PI_AGENT_ENTRY
}

function managedPackages(env: NodeJS.ProcessEnv): Readonly<Record<string, ManagedPackage>> {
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
    { id: 'pi', command: process.execPath, args: [piAgentEntry(env)], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'ask' } },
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
  const profiles = [
    ['MISHU_DEV_FAKE_CODEX', 'codex'],
    ['MISHU_DEV_FAKE_MODES', 'opencode'],
  ] as const
  for (const [flag, id] of profiles) {
    if (env[flag] !== '1') continue
    const index = entries.findIndex((entry) => entry.id === id)
    entries[index] = {
      ...(entries[index] as AgentRegistryEntry),
      command: process.execPath,
      args: [fakeAgentEntry(env)],
      env: { MISHU_FAKE_AGENT_STATE_DIR: join(dataDir, 'fake-agent'), MISHU_FAKE_PROFILE: id === 'codex' ? 'codex' : 'modes', ...(id === 'opencode' ? { MISHU_FAKE_NO_STEERING: '1' } : {}) },
    }
  }
  return entries
}

export function childEnv(entry: AgentRegistryEntry, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(env)) {
    const dropped = entry.envDropPatterns.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern))
    if (!dropped && !SERVER_SECRETS.includes(name)) kept[name] = value
  }
  return { ...kept, ...entry.env }
}

export function agentStore(id: AgentId, env: NodeJS.ProcessEnv, fallbackHome: string): string | undefined {
  const home = env['HOME'] || fallbackHome
  switch (id) {
    case 'claude':
      return env['CLAUDE_CONFIG_DIR'] || join(home, '.claude')
    case 'codex':
      return env['CODEX_HOME'] || join(home, '.codex')
    case 'pi':
      return env['PI_CODING_AGENT_DIR'] || join(home, '.pi', 'agent')
    case 'fake':
      return env['MISHU_FAKE_AGENT_STATE_DIR']
    default:
      return undefined
  }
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

  #managedFor(id: AgentId): { pkg: ManagedPackage; installer: AgentInstaller } | undefined {
    const pkg = this.#managed[id]
    return pkg && this.#installer ? { pkg, installer: this.#installer } : undefined
  }

  #inspect(id: AgentId): { entry: AgentRegistryEntry; installed: boolean } | undefined {
    const base = this.#entries.find((e) => e.id === id)
    if (!base) return undefined
    const managed = this.#managedFor(id)
    const resolved = managed?.installer.resolve(id, managed.pkg)
    const launch = resolved ? { ...base, command: process.execPath, args: [resolved.script], env: { ...base.env, ...resolved.env } } : base
    const capabilities = this.#capabilities.get(id)
    return {
      entry: capabilities ? { ...launch, capabilities } : launch,
      installed: managed ? resolved !== undefined : findOnPath(launch.command, this.#env) !== undefined,
    }
  }

  get(id: AgentId): AgentRegistryEntry | undefined {
    return this.#inspect(id)?.entry
  }

  isManaged(id: AgentId): boolean {
    return this.#managedFor(id) !== undefined
  }

  isInstalled(id: AgentId): boolean {
    return this.#inspect(id)?.installed ?? false
  }

  list(): AgentInfo[] {
    return this.#entries.map(({ id }) => {
      const { entry, installed } = this.#inspect(id) as { entry: AgentRegistryEntry; installed: boolean }
      const managed = this.#managedFor(id)
      return { ...entry, installed, ...(managed ? { install: managed.installer.state(id, managed.pkg) } : {}) }
    })
  }

  install(id: AgentId): AgentInstall {
    const managed = this.#managedFor(id)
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
    return childEnv(entry, this.#env)
  }

  storeOf(id: AgentId): string | undefined {
    const entry = this.#entries.find((candidate) => candidate.id === id)
    if (entry === undefined) return undefined
    return agentStore(id, this.childEnv(entry), homedir())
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
