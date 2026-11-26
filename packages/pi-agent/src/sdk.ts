import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAgentSession, createCodemodeExtension, createMcpExtension, createToolSearchExtension, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent'
import type { AgentSession, ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type { PiEvent, PiHost, PiImage, PiMcpServer, PiMessage, PiModel, PiSessionPort, PiSessionRequest, PiThinkingLevel, PiUsage, ToolGate } from './pi.ts'

// Runs before every tool call, and an error in it blocks the call, so a failing gate never lets a tool through.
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

// The servers the ACP client passed in `session/new`, added next to the ones Pi reads from its own mcp.json.
function clientServers(servers: readonly PiMcpServer[]): ExtensionFactory {
  return (pi) => {
    for (const { name, config } of servers) {
      if ('url' in config) pi.registerMcpServer(name, { url: config.url, headers: { ...config.headers }, exposure: config.exposure, timeout: config.timeout })
      else pi.registerMcpServer(name, { command: config.command, args: [...config.args], env: { ...config.env }, exposure: config.exposure, timeout: config.timeout })
    }
  }
}

class SdkSession implements PiSessionPort {
  readonly #session: AgentSession

  constructor(session: AgentSession) {
    this.#session = session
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

  // `dispose()` alone leaves the MCP servers of the extensions running: Pi closes them when the extensions are told the session ends.
  async close(): Promise<void> {
    await this.#session.abort()
    await this.#session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    this.#session.dispose()
  }
}

// Where Pi keeps its sessions, chosen as the `pi` command chooses: the environment variable, else the sessionDir of settings.json, else Pi's own folder (undefined).
function sessionDirOf(settings: SettingsManager): string | undefined {
  const chosen = process.env['PI_CODING_AGENT_SESSION_DIR'] || settings.getSessionDir()
  if (chosen === undefined || chosen === '') return undefined
  return chosen === '~' ? homedir() : chosen.startsWith('~/') ? join(homedir(), chosen.slice(2)) : chosen
}

export interface SdkHostOptions {
  // Tests give a runtime with a scripted provider. Left out, the host reads Pi's own configuration: `PI_CODING_AGENT_DIR` or `~/.pi/agent`, with its models.json, settings.json and auth.json.
  readonly modelRuntime?: ModelRuntime
}

// A host over the official Pi SDK. It passes no model, provider or key: the session starts on what Pi's settings choose, as `pi` itself would.
export async function createSdkHost(options: SdkHostOptions = {}): Promise<PiHost> {
  const modelRuntime = options.modelRuntime ?? (await ModelRuntime.create())
  const agentDir = getAgentDir()

  async function start(request: PiSessionRequest, pick: (settings: SettingsManager) => SessionManager | undefined): Promise<PiSessionPort | undefined> {
    // Pi picks the session's model from its list of usable models, which it refreshes in the background. Wait for the refresh, so a login made since the last session counts.
    await modelRuntime.getAvailable()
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
    return new SdkSession(session)
  }

  return {
    models: async () => await modelRuntime.getAvailable(),
    create: async (request) => {
      const port = await start(request, (settings) => SessionManager.create(request.cwd, sessionDirOf(settings)))
      if (port === undefined) throw new Error('Pi did not create a session')
      return port
    },
    open: (id, request) =>
      start(request, (settings) => {
        const dir = sessionDirOf(settings)
        const file = SessionManager.findById(request.cwd, id, dir)
        return file === undefined ? undefined : SessionManager.open(file, dir, request.cwd)
      }),
  }
}
