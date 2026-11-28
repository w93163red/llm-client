import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAgentSession, createCodemodeExtension, createMcpExtension, createToolSearchExtension, DefaultResourceLoader, getAgentDir, loadSkillsFromDir, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent'
import type { AgentSession, ExtensionFactory, Skill } from '@earendil-works/pi-coding-agent'
import { forkLeaf } from './fork.ts'
import type { PiCommand, PiEvent, PiHost, PiImage, PiMcpServer, PiMessage, PiModel, PiSessionPort, PiSessionRequest, PiSessionSummary, PiThinkingLevel, PiUsage, ToolGate } from './pi.ts'

// Pi blocks the call when a tool_call handler throws, so a failing gate never lets a tool through.
function gateExtension(gate: ToolGate): ExtensionFactory {
  return (pi) => {
    pi.on('tool_call', async (event, ctx) => {
      const hints = pi.getAllTools().find((tool) => tool.name === event.toolName)?.annotations
      const verdict = await gate(
        { toolCallId: event.toolCallId, name: event.toolName, input: event.input, readOnlyHint: hints?.readOnlyHint === true, nested: event.parentToolCallId !== undefined },
        ctx.signal,
      )
      return verdict.allow ? undefined : { block: true, reason: verdict.reason }
    })
  }
}

function clientServers(servers: readonly PiMcpServer[]): ExtensionFactory {
  return (pi) => {
    for (const { name, config } of servers) {
      if ('url' in config) pi.registerMcpServer(name, { url: config.url, headers: { ...config.headers }, exposure: config.exposure, timeout: config.timeout })
      else pi.registerMcpServer(name, { command: config.command, args: [...config.args], env: { ...config.env }, exposure: config.exposure, timeout: config.timeout })
    }
  }
}

const skillKey = ({ name, description }: Skill): string => `${name}\0${description}`

// The folders Mishu publishes its skill library into for Pi: its own agent folder and the shared ~/.agents/skills.
const userSkillDirs = (agentDir: string): string[] => [join(agentDir, 'skills'), join(process.env['HOME'] || homedir(), '.agents', 'skills')]

class SdkSession implements PiSessionPort {
  readonly #session: AgentSession
  readonly #agentDir: string

  constructor(session: AgentSession, agentDir: string) {
    this.#session = session
    this.#agentDir = agentDir
  }

  get id(): string {
    return this.#session.sessionId
  }

  subscribe(listener: (event: PiEvent) => void): () => void {
    return this.#session.subscribe(listener)
  }

  prompt(text: string, images: readonly PiImage[]): Promise<void> {
    return this.#session.prompt(text, images.length === 0 ? undefined : { images: [...images] })
  }

  abort(): Promise<void> {
    return this.#session.abort()
  }

  waitForIdle(): Promise<void> {
    return this.#session.waitForIdle()
  }

  model(): PiModel | undefined {
    return this.#session.model
  }

  setModel(model: PiModel): Promise<void> {
    return this.#session.setModel(model)
  }

  thinkingLevel(): PiThinkingLevel {
    return this.#session.thinkingLevel
  }

  thinkingLevels(): readonly PiThinkingLevel[] {
    return this.#session.supportsThinking() ? this.#session.getAvailableThinkingLevels() : []
  }

  setThinkingLevel(level: PiThinkingLevel): void {
    this.#session.setThinkingLevel(level)
  }

  usage(): PiUsage | undefined {
    const stats = this.#session.getSessionStats()
    const context = stats.contextUsage
    return context?.tokens == null ? undefined : { used: context.tokens, size: context.contextWindow, cost: stats.cost }
  }

  history(): readonly PiMessage[] {
    return this.#session.sessionManager.getBranch().flatMap((entry) => (entry.type === 'message' ? [entry.message] : []))
  }

  commands(): readonly PiCommand[] {
    const extensions = this.#session.extensionRunner.getRegisteredCommands().map(({ invocationName, description }): PiCommand => ({ name: invocationName, description: description ?? '' }))
    const templates = this.#session.promptTemplates.map(({ name, description, argumentHint }): PiCommand => ({ name, description, ...(argumentHint ? { hint: argumentHint } : {}) }))
    const skills = this.#session.resourceLoader.getSkills().skills.map(({ name, description }): PiCommand => ({ name: `skill:${name}`, description }))
    return [...extensions, ...templates, ...skills]
  }

  // Pi reads skills once, when the session starts, so a skill written since then stays unknown until Pi reloads its resources.
  async refreshSkills(): Promise<boolean> {
    if (this.#session.isStreaming || this.#session.isCompacting) return false
    const dirs = userSkillDirs(this.#agentDir)
    const onDisk = new Set(dirs.flatMap((dir) => loadSkillsFromDir({ dir, source: 'user' }).skills).map(skillKey))
    const loaded = this.#session.resourceLoader.getSkills().skills.filter((skill) => dirs.some((dir) => skill.filePath.startsWith(`${dir}/`)))
    if (loaded.length === onDisk.size && loaded.every((skill) => onDisk.has(skillKey(skill)))) return false
    await this.#session.reload()
    return true
  }

  // `dispose()` alone leaves the MCP servers of the extensions running: Pi closes them when the extensions are told the session ends.
  async close(): Promise<void> {
    await this.#session.abort()
    await this.#session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    this.#session.dispose()
  }
}

function sessionDirLikePiCli(settings: SettingsManager): string | undefined {
  const chosen = process.env['PI_CODING_AGENT_SESSION_DIR'] || settings.getSessionDir()
  if (chosen === undefined || chosen === '') return undefined
  return chosen === '~' ? homedir() : chosen.startsWith('~/') ? join(homedir(), chosen.slice(2)) : chosen
}

export interface SdkHostOptions {
  readonly modelRuntime?: ModelRuntime
}

export async function createSdkHost(options: SdkHostOptions = {}): Promise<PiHost> {
  const modelRuntime = options.modelRuntime ?? (await ModelRuntime.create())
  const agentDir = getAgentDir()

  async function refreshAvailableModels(): Promise<void> {
    await modelRuntime.getAvailable()
  }

  async function start(request: PiSessionRequest, pick: (settings: SettingsManager) => SessionManager | undefined): Promise<PiSessionPort | undefined> {
    await refreshAvailableModels()
    const settingsManager = SettingsManager.create(request.cwd, agentDir)
    const sessionManager = pick(settingsManager)
    if (sessionManager === undefined) return undefined
    const resourceLoader = new DefaultResourceLoader({
      cwd: request.cwd,
      agentDir,
      settingsManager,
      extensionFactories: [gateExtension(request.gate), createCodemodeExtension({ mode: 'on' }), createToolSearchExtension(), createMcpExtension(), clientServers(request.mcpServers)],
    })
    await resourceLoader.reload()
    const { session } = await createAgentSession({ cwd: request.cwd, agentDir, modelRuntime, settingsManager, resourceLoader, sessionManager })
    try {
      await session.bindExtensions({})
    } catch (error) {
      session.dispose()
      throw error
    }
    return new SdkSession(session, agentDir)
  }

  return {
    list: async (cwd) => {
      const dir = sessionDirLikePiCli(SettingsManager.create(cwd ?? process.cwd(), agentDir))
      const found = cwd === undefined ? await SessionManager.listAll(dir) : await SessionManager.list(cwd, dir)
      return found.map((info): PiSessionSummary => ({ id: info.id, cwd: info.cwd, title: info.name ?? (info.firstMessage === '' ? null : info.firstMessage), modified: info.modified }))
    },
    models: async () => await modelRuntime.getAvailable(),
    create: async (request) => {
      const port = await start(request, (settings) => SessionManager.create(request.cwd, sessionDirLikePiCli(settings)))
      if (port === undefined) throw new Error('Pi did not create a session')
      return port
    },
    open: (id, request) =>
      start(request, (settings) => {
        const dir = sessionDirLikePiCli(settings)
        const file = SessionManager.findById(request.cwd, id, dir)
        return file === undefined ? undefined : SessionManager.open(file, dir, request.cwd)
      }),
    fork: (id, request, point) =>
      start(request, (settings) => {
        const dir = sessionDirLikePiCli(settings)
        const file = SessionManager.findById(request.cwd, id, dir)
        if (file === undefined) return undefined
        const copy = SessionManager.open(file, dir, request.cwd)
        const leaf = point === undefined ? copy.getLeafId() : forkLeaf(copy.getBranch(), point)
        if (leaf === null) return SessionManager.create(request.cwd, dir)
        copy.createBranchedSession(leaf)
        return copy
      }),
  }
}
