import { agent, methods, RequestError } from '@agentclientprotocol/sdk'
import type { AgentApp, AgentContext, ContentBlock, McpServer, PermissionOption, SessionConfigOption, SessionModeState, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { updatesFor } from './mapping.ts'
import { piMcpServers } from './mcp.ts'
import { configOptions, DEFAULT_MODE, MODEL_OPTION, ModeId, modeState, modelValue, THINKING_OPTION } from './options.ts'
import type { GateCall, GateVerdict, PiHost, PiImage, PiModel, PiSessionPort, PiSessionRequest, PiThinkingLevel, ToolGate } from './pi.ts'
import { assistantCount, replayUpdates } from './replay.ts'
import { changesThings, describeTool, readPriorText } from './tools.ts'
import type { FileReader } from './tools.ts'
import { Turn } from './turn.ts'

const NO_LOGIN =
  "Pi has no model to use. Log in with `pi` and then /login, set the API key variable of a provider, or describe a provider in Pi's models.json (Pi's docs/providers.md and docs/models.md explain each), then start the session again."

const PERMISSION_OPTIONS: readonly PermissionOption[] = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'allow-always', name: 'Always allow this tool in this session', kind: 'allow_always' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
]

const ALLOW: GateVerdict = { allow: true }

export interface PiAgentOptions {
  readonly host: PiHost
  readonly files?: FileReader
}

export interface PiAgent {
  readonly app: AgentApp
  readonly close: () => Promise<void>
}

// Updates go out in the order Pi produced them. `flush` resolves once every one has been written, so a prompt answers after its updates.
class Outbox {
  readonly #client: AgentContext
  readonly #sessionId: string
  #tail: Promise<void> = Promise.resolve()

  constructor(client: AgentContext, sessionId: string) {
    this.#client = client
    this.#sessionId = sessionId
  }

  send(update: SessionUpdate): void {
    this.#tail = this.#tail.then(() => this.#client.notify(methods.client.session.update, { sessionId: this.#sessionId, update }))
    // A failed write also rejects `flush`, which the prompt that is waiting on it reports. This marks it handled for the idle case.
    this.#tail.catch(() => undefined)
  }

  flush(): Promise<void> {
    return this.#tail
  }
}

interface Live {
  readonly port: PiSessionPort
  readonly cwd: string
  readonly turn: Turn
  readonly outbox: Outbox
  readonly approved: Set<string>
  models: readonly PiModel[]
  mode: ModeId
  prompt: AbortController | null
  readonly unsubscribe: () => void
}

function promptText(blocks: readonly ContentBlock[]): string {
  return blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
}

function promptImages(blocks: readonly ContentBlock[]): PiImage[] {
  return blocks.flatMap((block): PiImage[] => (block.type === 'image' ? [{ type: 'image', data: block.data, mimeType: block.mimeType }] : []))
}

const isThinkingLevel = (levels: readonly PiThinkingLevel[], value: string): value is PiThinkingLevel => levels.some((level) => level === value)

export function createPiAgent({ host, files = { read: readPriorText } }: PiAgentOptions): PiAgent {
  const lives = new Map<string, Live>()

  function optionsOf(live: Live): SessionConfigOption[] {
    return configOptions({ models: live.models, model: live.port.model(), levels: live.port.thinkingLevels(), level: live.port.thinkingLevel() })
  }

  function modesOf(live: Live): SessionModeState {
    return modeState(live.mode)
  }

  function find(sessionId: string): Live {
    const live = lives.get(sessionId)
    if (live === undefined) throw RequestError.sessionNotFound(sessionId)
    return live
  }

  async function ask(live: Live, client: AgentContext, call: GateCall, cancelled: AbortSignal): Promise<GateVerdict> {
    const { title, kind, content } = describeTool({ id: call.toolCallId, name: call.name, input: call.input }, live.cwd, files)
    let response
    try {
      response = await client.request(
        methods.client.session.requestPermission,
        { sessionId: live.port.id, toolCall: { toolCallId: call.toolCallId, title, kind, rawInput: call.input, content }, options: [...PERMISSION_OPTIONS] },
        { cancellationSignal: cancelled, stopWaitingOnCancel: true },
      )
    } catch (error) {
      if (cancelled.aborted) return { allow: false, reason: 'The request was cancelled before the user answered.' }
      throw error
    }
    const { outcome } = response
    const chosen = outcome.outcome === 'selected' ? PERMISSION_OPTIONS.find((option) => option.optionId === outcome.optionId)?.kind : undefined
    if (chosen === 'allow_always') live.approved.add(call.name)
    if (chosen === 'allow_once' || chosen === 'allow_always') return ALLOW
    return { allow: false, reason: `The user did not allow this ${call.name} call.` }
  }

  // Runs for every tool call Pi makes. In ask mode a call that may change things waits for the user; every other call is announced as running.
  async function decide(live: Live, client: AgentContext, call: GateCall, signal: AbortSignal | undefined): Promise<GateVerdict> {
    const asks = live.mode === 'ask' && !call.nested && changesThings(call.name, call.readOnlyHint) && !live.approved.has(call.name)
    if (asks) {
      const cancelled = AbortSignal.any([...(signal ? [signal] : []), ...(live.prompt ? [live.prompt.signal] : [])])
      const verdict = await ask(live, client, call, cancelled)
      if (!verdict.allow) return verdict
    }
    const edits = live.turn.edits(call.toolCallId)
    live.outbox.send({ sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: 'in_progress', ...(edits.length > 0 ? { content: edits } : {}) })
    return ALLOW
  }

  async function adopt(client: AgentContext, cwd: string, mcpServers: readonly McpServer[], make: (request: PiSessionRequest) => Promise<PiSessionPort | undefined>): Promise<Live | undefined> {
    const slot: { live: Live | undefined } = { live: undefined }
    const gate: ToolGate = (call, signal) =>
      slot.live === undefined ? Promise.resolve({ allow: false, reason: 'The session is not ready for tool calls.' }) : decide(slot.live, client, call, signal)
    const port = await make({ cwd, mcpServers: piMcpServers(mcpServers), gate })
    if (port === undefined) return undefined
    const outbox = new Outbox(client, port.id)
    const turn = new Turn({ cwd, reader: files, usage: () => port.usage(), options: () => (slot.live === undefined ? [] : optionsOf(slot.live)) })
    const unsubscribe = port.subscribe((event) => {
      for (const update of updatesFor(event, turn)) outbox.send(update)
    })
    const live: Live = { port, cwd, turn, outbox, approved: new Set(), models: await host.models(), mode: DEFAULT_MODE, prompt: null, unsubscribe }
    slot.live = live
    lives.set(port.id, live)
    return live
  }

  async function release(live: Live): Promise<void> {
    live.unsubscribe()
    lives.delete(live.port.id)
    await live.port.close()
  }

  return {
    close: async () => {
      await Promise.all([...lives.values()].map(release))
    },
    app: agent({ name: 'mishu-pi-agent' })
      .onRequest(methods.agent.initialize, () => ({
        protocolVersion: 1,
        agentInfo: { name: 'mishu-pi-agent', version: '0.0.0' },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, audio: false, embeddedContext: false },
          mcpCapabilities: { http: true, sse: false },
        },
      }))
      .onRequest(methods.agent.session.new, async ({ params, client }) => {
        if ((await host.models()).length === 0) throw RequestError.authRequired(undefined, NO_LOGIN)
        const live = await adopt(client, params.cwd, params.mcpServers, (request) => host.create(request))
        if (live === undefined) throw RequestError.internalError(undefined, 'Pi did not create a session')
        return { sessionId: live.port.id, configOptions: optionsOf(live), modes: modesOf(live) }
      })
      .onRequest(methods.agent.session.load, async ({ params, client }) => {
        const running = lives.get(params.sessionId)
        if (running?.prompt) throw RequestError.invalidRequest(undefined, 'a prompt is running in this session')
        if (running) await release(running)
        const live = await adopt(client, params.cwd, params.mcpServers, (request) => host.open(params.sessionId, request))
        if (live === undefined) throw RequestError.sessionNotFound(params.sessionId)
        for (const update of replayUpdates(live.port.history(), params.cwd)) live.outbox.send(update)
        await live.outbox.flush()
        return { configOptions: optionsOf(live), modes: modesOf(live) }
      })
      .onRequest(methods.agent.session.setMode, ({ params }) => {
        const mode = ModeId.safeParse(params.modeId)
        if (!mode.success) throw RequestError.invalidParams(undefined, `unknown mode ${params.modeId}`)
        find(params.sessionId).mode = mode.data
        return {}
      })
      .onRequest(methods.agent.session.setConfigOption, async ({ params }) => {
        const live = find(params.sessionId)
        const { value } = params
        if (typeof value !== 'string') throw RequestError.invalidParams(undefined, `${params.configId} takes a choice, not a switch`)
        if (params.configId === MODEL_OPTION) {
          const model = live.models.find((candidate) => modelValue(candidate) === value)
          if (model === undefined) throw RequestError.invalidParams(undefined, `Pi offers no model ${value}`)
          await live.port.setModel(model)
        } else if (params.configId === THINKING_OPTION) {
          const levels = live.port.thinkingLevels()
          if (!isThinkingLevel(levels, value)) throw RequestError.invalidParams(undefined, `the model does not offer thinking level ${value}`)
          live.port.setThinkingLevel(value)
        } else {
          throw RequestError.invalidParams(undefined, `unknown config option ${params.configId}`)
        }
        return { configOptions: optionsOf(live) }
      })
      .onRequest(methods.agent.session.prompt, async ({ params, signal }) => {
        const live = find(params.sessionId)
        if (live.prompt !== null) throw RequestError.invalidRequest(undefined, 'a prompt is already running in this session')
        const images = promptImages(params.prompt)
        if (images.length > 0 && live.port.model()?.input.includes('image') !== true) throw RequestError.invalidRequest(undefined, 'The current model does not accept images')
        const running = new AbortController()
        const stop = (): void => {
          running.abort()
        }
        signal.addEventListener('abort', stop, { once: true })
        live.prompt = running
        live.turn.begin(assistantCount(live.port.history()))
        try {
          await live.port.prompt(promptText(params.prompt), images)
          await live.port.waitForIdle()
          await live.outbox.flush()
          const end = live.turn.end()
          if (end.kind === 'failed') throw RequestError.internalError(undefined, end.message)
          return { stopReason: end.stopReason satisfies StopReason }
        } catch (error) {
          if (error instanceof RequestError) throw error
          throw RequestError.internalError(undefined, error instanceof Error ? error.message : String(error))
        } finally {
          signal.removeEventListener('abort', stop)
          live.prompt = null
        }
      })
      .onNotification(methods.agent.session.cancel, async ({ params }) => {
        const live = lives.get(params.sessionId)
        live?.prompt?.abort()
        await live?.port.abort()
      }),
  }
}
