import { constants } from 'node:fs'
import { access, readFile, writeFile } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { FAKE_AGENT_ENTRY } from '@mishu/acp-fake-agent'
import { AgentCapabilities, AgentId } from '@mishu/protocol'
import type { AgentInfo, AgentRegistryEntry } from '@mishu/protocol'
import { z } from 'zod'

const CLAUDE_ENV_DROP = ['CLAUDECODE', 'CLAUDE_CODE_*']

export function builtinEntries(env: NodeJS.ProcessEnv, dataDir: string): AgentRegistryEntry[] {
  const entries: AgentRegistryEntry[] = [
    {
      id: 'claude',
      command: 'npx',
      args: ['-y', '@agentclientprotocol/claude-agent-acp@0.106.0'],
      envDropPatterns: CLAUDE_ENV_DROP,
      strictMode: { via: 'session-mode', modeId: 'default' },
    },
    {
      id: 'codex',
      command: 'npx',
      args: ['-y', '@agentclientprotocol/codex-acp@2.6.0'],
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
      args: [FAKE_AGENT_ENTRY],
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
      args: [FAKE_AGENT_ENTRY],
      env: { MISHU_FAKE_AGENT_STATE_DIR: join(dataDir, 'fake-agent'), MISHU_FAKE_PROFILE: id === 'codex' ? 'codex' : 'modes' },
    }
  }
  return entries
}

async function executableOnPath(command: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  const candidates = isAbsolute(command) || command.includes('/') ? [command] : (env['PATH'] ?? '').split(delimiter).filter((dir) => dir !== '').map((dir) => join(dir, command))
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      return true
    } catch {
      continue
    }
  }
  return false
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

  private constructor(options: AgentRegistryOptions) {
    this.#entries = builtinEntries(options.env, options.dataDir)
    this.#env = options.env
    this.#cachePath = join(options.dataDir, 'agent-capabilities.json')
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

  get(id: AgentId): AgentRegistryEntry | undefined {
    const entry = this.#entries.find((e) => e.id === id)
    if (!entry) return undefined
    const capabilities = this.#capabilities.get(id)
    return capabilities ? { ...entry, capabilities } : entry
  }

  async isInstalled(id: AgentId): Promise<boolean> {
    const entry = this.get(id)
    return entry ? executableOnPath(entry.command, this.#env) : false
  }

  async list(): Promise<AgentInfo[]> {
    return Promise.all(
      this.#entries.map(async (entry) => {
        const withCapabilities = this.get(entry.id) ?? entry
        return { ...withCapabilities, installed: await this.isInstalled(entry.id) }
      }),
    )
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
