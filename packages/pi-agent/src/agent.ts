import { fileURLToPath } from 'node:url'
import { agent, methods, RequestError } from '@agentclientprotocol/sdk'
import type { AgentApp, AgentContext, AvailableCommand, ContentBlock, McpServer, PermissionOption, SessionCapabilities, SessionConfigOption, SessionModeState, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { z } from 'zod'
import { updatesFor } from './mapping.ts'
import { piMcpServers } from './mcp.ts'
import { configOptions, DEFAULT_MODE, MODEL_OPTION, ModeId, modeState, modelValue, THINKING_OPTION } from './options.ts'
import { PiForkPointMissing } from './pi.ts'
import type { GateCall, GateVerdict, PiForkPoint, PiHost, PiImage, PiModel, PiSessionPort, PiSessionRequest, PiThinkingLevel, ToolGate } from './pi.ts'
import { assistantCount, replayUpdates } from './replay.ts'
import { changesThings, describeTool, readPriorText } from './tools.ts'
import type { FileReader } from './tools.ts'
import { parseMessageId, Turn } from './turn.ts'

const NO_LOGIN =
  "Pi has no model to use. Log in with `pi` and then /login, set the API key variable of a provider, or describe a provider in Pi's models.json (Pi's docs/providers.md and docs/models.md explain each), then start the session again."

const PERMISSION_OPTIONS: readonly PermissionOption[] = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'allow-always', name: 'Always allow this tool in this session', kind: 'allow_always' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
]

const ALLOW: GateVerdict = { allow: true }

const SESSION_CAPABILITIES = { fork: {}, list: {} } as SessionCapabilities

const ForkMeta = z.looseObject({
  jetbrains: z.looseObject({ air: z.looseObject({ fork: z.looseObject({ version: z.literal(1), messageId: z.string().min(1) }).optional() }).optional() }).optional(),
})

const ForkParams = z.object({
  sessionId: z.string().min(1),
  cwd: z.string().min(1),
  mcpServers: z.array(z.custom<McpServer>((value) => typeof value === 'object' && value !== null && 'name' in value)).default([]),
  _meta: ForkMeta.nullish(),
})

const missingForkPoint = (messageId: string, sessionId: string): RequestError => RequestError.invalidParams({ messageId }, `Fork point message ${messageId} was not found in session ${sessionId}`)

function forkPoint(messageId: string | undefined, sessionId: string): PiForkPoint | undefined {
  if (messageId === undefined) return undefined
  const point = parseMessageId(messageId)
  if (point === undefined) throw missingForkPoint(messageId, sessionId)
  return point
}

export interface PiAgentOptions {
  readonly host: PiHost
  readonly files?: FileReader
}

export interface PiAgent {
  readonly app: AgentApp
  readonly close: () => Promise<void>
}

class Outbox {
  readonly #client: AgentContext
  readonly #sessionId: string
  #tail: Promise<void> = Promise.resolve()
  #failure: { readonly error: unknown } | undefined

  constructor(client: AgentContext, sessionId: string) {
    this.#client = client
    this.#sessionId = sessionId
  }

  send(update: SessionUpdate): void {
    this.#tail = this.#tail.then(async () => {
      if (this.#failure !== undefined) return
      try {
        await this.#client.notify(methods.client.session.update, { sessionId: this.#sessionId, update })
      } catch (error) {
        this.#failure = { error }
      }
    })
  }

  async flush(): Promise<void> {
    await this.#tail
    if (this.#failure !== undefined) throw this.#failure.error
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

type LinkBlock = Extract<ContentBlock, { type: 'resource_link' }>

function attachedFileLine({ uri, name, mimeType }: LinkBlock): string {
  const place = uri.startsWith('file:') ? fileURLToPath(uri) : uri
  return `- ${place} (${[name, mimeType].filter((part) => part !== undefined).join(', ')})`
}

function promptText(blocks: readonly ContentBlock[]): string {
  const text = blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
  const links = blocks.filter((block): block is LinkBlock => block.type === 'resource_link')
  if (links.length === 0) return text
  return `${text}${text === '' ? '' : '\n\n'}Attached files:\n${links.map(attachedFileLine).join('\n')}`
}

function announceCommands(live: Live): void {
  const availableCommands = live.port.commands().map(({ name, description, hint }): AvailableCommand => ({ name, description, ...(hint === undefined ? {} : { input: { hint } }) }))
  if (availableCommands.length > 0) live.outbox.send({ sessionUpdate: 'available_commands_update', availableCommands })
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
          sessionCapabilities: SESSION_CAPABILITIES,
          promptCapabilities: { image: true, audio: false, embeddedContext: false },
          mcpCapabilities: { http: true, sse: false },
        },
      }))
      .onRequest(methods.agent.session.new, async ({ params, client }) => {
        if ((await host.models()).length === 0) throw RequestError.authRequired(undefined, NO_LOGIN)
        const live = await adopt(client, params.cwd, params.mcpServers, (request) => host.create(request))
        if (live === undefined) throw RequestError.internalError(undefined, 'Pi did not create a session')
        announceCommands(live)
        await live.outbox.flush()
        return { sessionId: live.port.id, configOptions: optionsOf(live), modes: modesOf(live) }
      })
      .onRequest(methods.agent.session.list, async ({ params }) => {
        const found = await host.list(params.cwd ?? undefined)
        const sessions = [...found].sort((a, b) => b.modified.getTime() - a.modified.getTime())
        return { sessions: sessions.map(({ id, cwd, title, modified }) => ({ sessionId: id, cwd, title, updatedAt: modified.toISOString() })) }
      })
      .onRequest(methods.agent.session.load, async ({ params, client }) => {
        const running = lives.get(params.sessionId)
        if (running?.prompt) throw RequestError.invalidRequest(undefined, 'a prompt is running in this session')
        if (running) await release(running)
        const live = await adopt(client, params.cwd, params.mcpServers, (request) => host.open(params.sessionId, request))
        if (live === undefined) throw RequestError.sessionNotFound(params.sessionId)
        for (const update of replayUpdates(live.port.history(), params.cwd)) live.outbox.send(update)
        announceCommands(live)
        await live.outbox.flush()
        return { configOptions: optionsOf(live), modes: modesOf(live) }
      })
      .onRequest('session/fork', ForkParams, async ({ params, client }) => {
        const messageId = params._meta?.jetbrains?.air?.fork?.messageId
        const point = forkPoint(messageId, params.sessionId)
        let live: Live | undefined
        try {
          live = await adopt(client, params.cwd, params.mcpServers, (request) => host.fork(params.sessionId, request, point))
        } catch (error) {
          if (error instanceof PiForkPointMissing && messageId !== undefined) throw missingForkPoint(messageId, params.sessionId)
          throw error
        }
        if (live === undefined) throw RequestError.sessionNotFound(params.sessionId)
        announceCommands(live)
        await live.outbox.flush()
        return { sessionId: live.port.id, configOptions: optionsOf(live), modes: modesOf(live) }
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
          if (await live.port.refreshSkills()) announceCommands(live)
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
