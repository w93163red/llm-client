import { client, methods } from '@agentclientprotocol/sdk'
import type { AgentApp, AnyMessage, ClientConnection, PermissionOptionKind, RequestPermissionRequest, SessionUpdate, Stream } from '@agentclientprotocol/sdk'
import { PiForkPointMissing } from '../src/pi.ts'
import type { PiAssistantMessage, PiCommand, PiEvent, PiForkPoint, PiHost, PiImage, PiMessage, PiModel, PiSessionPort, PiSessionRequest, PiSessionSummary, PiThinkingLevel, PiUsage } from '../src/pi.ts'

const USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

export function assistant(content: PiAssistantMessage['content'], extra: Partial<PiAssistantMessage> = {}): PiAssistantMessage {
  return { role: 'assistant', content, api: 'test', provider: 'test', model: 'test', usage: USAGE, stopReason: 'stop', timestamp: 0, ...extra }
}

export function user(text: string): PiMessage {
  return { role: 'user', content: text, timestamp: 0 }
}

export function toolResult(toolCallId: string, toolName: string, text: string, isError = false): PiMessage {
  return { role: 'toolResult', toolCallId, toolName, content: [{ type: 'text', text }], isError, timestamp: 0 }
}

const event = (value: object): PiEvent => value as PiEvent

export const pi = {
  messageStart: (message: PiMessage): PiEvent => event({ type: 'message_start', message }),
  messageEnd: (message: PiMessage): PiEvent => event({ type: 'message_end', message }),
  textDelta: (delta: string, contentIndex = 0): PiEvent => event({ type: 'message_update', message: assistant([]), assistantMessageEvent: { type: 'text_delta', contentIndex, delta, partial: assistant([]) } }),
  thinkingDelta: (delta: string, contentIndex = 0): PiEvent => event({ type: 'message_update', message: assistant([]), assistantMessageEvent: { type: 'thinking_delta', contentIndex, delta, partial: assistant([]) } }),
  toolStart: (toolCallId: string, toolName: string, args: unknown): PiEvent => event({ type: 'tool_execution_start', toolCallId, toolName, args }),
  toolUpdate: (toolCallId: string, toolName: string, partialResult: unknown): PiEvent => event({ type: 'tool_execution_update', toolCallId, toolName, args: {}, partialResult }),
  toolEnd: (toolCallId: string, toolName: string, result: unknown, isError = false): PiEvent => event({ type: 'tool_execution_end', toolCallId, toolName, result, isError }),
  turnEnd: (): PiEvent => event({ type: 'turn_end', message: assistant([]), toolResults: [] }),
  settled: (aborted = false): PiEvent => event({ type: 'agent_settled', aborted }),
  thinkingLevelChanged: (level: string): PiEvent => event({ type: 'thinking_level_changed', level }),
  nameChanged: (name: string | undefined): PiEvent => event({ type: 'session_info_changed', name }),
}

export function model(provider: string, id: string, input: ('text' | 'image')[] = ['text']): PiModel {
  return { id, name: id.toUpperCase(), api: 'test', provider, baseUrl: '', reasoning: true, input, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 }
}

export type Script = (session: StubSession, text: string, images: readonly PiImage[]) => Promise<void>

export class StubSession implements PiSessionPort {
  readonly id: string
  readonly request: PiSessionRequest
  readonly listeners = new Set<(event: PiEvent) => void>()
  readonly prompts: string[] = []
  readonly images: PiImage[][] = []
  readonly models: Record<string, PiModel>
  current: PiModel
  level: PiThinkingLevel = 'medium'
  levels: PiThinkingLevel[] = ['off', 'low', 'medium', 'high']
  saved: PiMessage[] = []
  announced: readonly PiCommand[] = []
  script: Script = () => Promise.resolve()
  aborted = 0
  closed = false
  contextUsage: PiUsage | undefined = { used: 10, size: 1000, cost: 0.5 }
  #abort = new AbortController()

  constructor(id: string, request: PiSessionRequest, models: readonly PiModel[]) {
    this.id = id
    this.request = request
    this.models = Object.fromEntries(models.map((m) => [`${m.provider}/${m.id}`, m]))
    this.current = models[0] as PiModel
  }

  get signal(): AbortSignal {
    return this.#abort.signal
  }

  emit(...events: PiEvent[]): void {
    for (const e of events) for (const listener of this.listeners) listener(e)
  }

  subscribe(listener: (event: PiEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async prompt(text: string, images: readonly PiImage[]): Promise<void> {
    this.prompts.push(text)
    this.images.push([...images])
    this.#abort = new AbortController()
    await this.script(this, text, images)
  }

  abort(): Promise<void> {
    this.aborted += 1
    this.#abort.abort()
    return Promise.resolve()
  }

  waitForIdle(): Promise<void> {
    return Promise.resolve()
  }

  model(): PiModel | undefined {
    return this.current
  }

  setModel(next: PiModel): Promise<void> {
    this.current = next
    return Promise.resolve()
  }

  thinkingLevel(): PiThinkingLevel {
    return this.level
  }

  thinkingLevels(): readonly PiThinkingLevel[] {
    return this.levels
  }

  setThinkingLevel(level: PiThinkingLevel): void {
    this.level = level
  }

  usage(): PiUsage | undefined {
    return this.contextUsage
  }

  history(): readonly PiMessage[] {
    return this.saved
  }

  commands(): readonly PiCommand[] {
    return this.announced
  }

  refreshed = 0
  refreshes = false

  refreshSkills(): Promise<boolean> {
    this.refreshed++
    return Promise.resolve(this.refreshes)
  }

  close(): Promise<void> {
    this.closed = true
    return Promise.resolve()
  }
}

export class StubHost implements PiHost {
  readonly sessions = new Map<string, StubSession>()
  available: PiModel[]
  script: Script = () => Promise.resolve()
  announced: readonly PiCommand[] = []
  readonly forks: (PiForkPoint | undefined)[] = []
  #count = 0

  constructor(available: PiModel[] = [model('p', 'm1'), model('p', 'm2', ['text', 'image'])]) {
    this.available = available
  }

  listed: PiSessionSummary[] = []
  listCalls: (string | undefined)[] = []

  list(cwd: string | undefined): Promise<readonly PiSessionSummary[]> {
    this.listCalls.push(cwd)
    return Promise.resolve(this.listed.filter((summary) => cwd === undefined || summary.cwd === cwd))
  }

  models(): Promise<readonly PiModel[]> {
    return Promise.resolve(this.available)
  }

  create(request: PiSessionRequest): Promise<PiSessionPort> {
    const session = new StubSession(`stub-${String(++this.#count)}`, request, this.available)
    session.script = (...args) => this.script(...args)
    session.announced = this.announced
    this.sessions.set(session.id, session)
    return Promise.resolve(session)
  }

  open(id: string, request: PiSessionRequest): Promise<PiSessionPort | undefined> {
    const known = this.sessions.get(id)
    if (known === undefined) return Promise.resolve(undefined)
    const reopened = new StubSession(id, request, this.available)
    reopened.saved = known.saved
    reopened.script = (...args) => this.script(...args)
    reopened.announced = this.announced
    this.sessions.set(id, reopened)
    return Promise.resolve(reopened)
  }

  fork(id: string, request: PiSessionRequest, point: PiForkPoint | undefined): Promise<PiSessionPort | undefined> {
    const known = this.sessions.get(id)
    if (known === undefined) return Promise.resolve(undefined)
    this.forks.push(point)
    let kept = known.saved
    if (point !== undefined) {
      const assistants = known.saved.flatMap((message, at) => (message.role === 'assistant' ? [at] : []))
      const at = assistants[point.ordinal]
      if (at === undefined) return Promise.reject(new PiForkPointMissing())
      const next = known.saved.findIndex((message, i) => i > at && message.role === 'user')
      kept = known.saved.slice(0, next < 0 ? undefined : next)
    }
    const copy = new StubSession(`stub-${String(++this.#count)}`, request, this.available)
    copy.saved = [...kept]
    copy.script = (...args) => this.script(...args)
    this.sessions.set(copy.id, copy)
    return Promise.resolve(copy)
  }

  get(id: string): StubSession {
    const session = this.sessions.get(id)
    if (session === undefined) throw new Error(`no stub session ${id}`)
    return session
  }
}

export interface Harness {
  readonly connection: ClientConnection
  readonly updates: SessionUpdate[]
  readonly requests: RequestPermissionRequest[]
  answer: PermissionOptionKind | 'cancel' | 'hold'
  held: (() => void)[]
}

function pipe(): { a: Stream; b: Stream } {
  const left = new TransformStream<AnyMessage, AnyMessage>()
  const right = new TransformStream<AnyMessage, AnyMessage>()
  return { a: { readable: left.readable, writable: right.writable }, b: { readable: right.readable, writable: left.writable } }
}

export function connect(app: AgentApp): Harness {
  const updates: SessionUpdate[] = []
  const requests: RequestPermissionRequest[] = []
  const harness: Omit<Harness, 'connection'> & { connection?: ClientConnection } = { updates, requests, answer: 'allow_once', held: [] }
  const { a, b } = pipe()
  app.connect(a)
  const connection = client({ name: 'test' })
    .onNotification(methods.client.session.update, ({ params }) => {
      updates.push(params.update)
    })
    .onRequest(methods.client.session.requestPermission, async ({ params }) => {
      requests.push(params)
      if (harness.answer === 'hold') await new Promise<void>((resolve) => harness.held.push(resolve))
      const option = harness.answer === 'cancel' || harness.answer === 'hold' ? undefined : params.options.find((o) => o.kind === harness.answer)
      return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } }
    })
    .connect(b)
  harness.connection = connection
  return harness as Harness
}
