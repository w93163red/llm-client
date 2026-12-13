import { messageKeyOf } from '@mishu/protocol'
import type { SubagentFacts, ToolContent, ToolKind, ToolStatus, TranscriptEvent, TranscriptEventOf, TurnOutcome, UiPlacement } from '@mishu/protocol'
import { emptyMessage, MessageBuilder } from './builder.ts'
import type { ErrorData, MishuChunk, MishuDataParts, MishuMessage, MishuMetadata, PendingPermission, PlanData, RunState, SessionMeta, TerminalData, ToolMeta, ToolOutput, TurnEnd, UiData } from './types.ts'

export type EventMeta = Omit<SessionMeta, 'synced' | 'syncs'>

export type Emission =
  | { readonly kind: 'user'; readonly message: MishuMessage }
  | { readonly kind: 'chunk'; readonly chunk: MishuChunk; readonly turn: boolean }
  | { readonly kind: 'patch'; readonly messageId: string; readonly chunks: readonly MishuChunk[] }
  | { readonly kind: 'snapshot'; readonly userId: string; readonly snapshot: boolean }
  | { readonly kind: 'end' }

export interface TranslatorOptions {
  readonly attachmentUrl: (id: string) => string
}

type ToolMetadata = NonNullable<Extract<MishuChunk, { type: 'tool-input-start' }>['toolMetadata']>
type ProviderMetadata = NonNullable<Extract<MishuChunk, { type: 'text-start' }>['providerMetadata']>
type SteeringPart = Extract<MishuChunk, { type: 'steering-message' }>['parts'][number]

const MAX_TERMINAL_CHARS = 1_000_000

const asToolMetadata = (meta: ToolMeta): ToolMetadata => meta as unknown as ToolMetadata
const mishuMetadata = (value: object): ProviderMetadata => ({ mishu: value as unknown as ProviderMetadata[string] })

interface ToolState {
  title: string
  toolKind: ToolKind
  status: ToolStatus
  rawInput: unknown
  content: readonly ToolContent[]
  output: string
  terminal: TerminalData | null
  durationMs: number | null
  startedAt: string
  subagent: SubagentFacts | undefined
  owner: string | null
  messageId: string
  created: boolean
  sentInput: string
  child: MishuMessage | undefined
  sent: { status: ToolStatus; content: readonly ToolContent[]; output: string; durationMs: number | null; subagent: SubagentFacts | undefined; child: MishuMessage | undefined } | null
}

interface Surface {
  readonly partId: string
  readonly data: UiData
}

interface Child {
  readonly builder: MessageBuilder
  readonly lane: Lane
  dirty: boolean
}

interface OpenMessage {
  readonly id: string
  readonly turn: boolean
  readonly lane: Lane
}

class Lane {
  readonly #send: (chunk: MishuChunk) => void
  #current: { readonly kind: 'text' | 'reasoning'; readonly id: string } | null = null
  readonly #streamed = new Map<string, string>()

  constructor(send: (chunk: MishuChunk) => void) {
    this.#send = send
  }

  close(): void {
    const open = this.#current
    if (open === null) return
    this.#current = null
    this.#send(open.kind === 'text' ? { type: 'text-end', id: open.id } : { type: 'reasoning-end', id: open.id })
  }

  text(id: string, delta: string): void {
    this.#stream('text', id, delta)
    this.#streamed.set(id, (this.#streamed.get(id) ?? '') + delta)
  }

  reasoning(id: string, delta: string): void {
    this.#stream('reasoning', id, delta)
  }

  final(id: string, text: string): void {
    const known = this.#streamed.get(id)
    if (known === undefined) {
      if (text === '') return
      this.text(id, text)
    }
    else if (text.length > known.length && text.startsWith(known)) this.text(id, text.slice(known.length))
    if (this.#current?.kind === 'text' && this.#current.id === id) this.close()
  }

  #stream(kind: 'text' | 'reasoning', id: string, delta: string): void {
    const open = this.#current
    if (open?.kind !== kind || open.id !== id) {
      this.close()
      this.#current = { kind, id }
      this.#send(kind === 'text' ? { type: 'text-start', id, providerMetadata: mishuMetadata({ id }) } : { type: 'reasoning-start', id })
    }
    this.#send(kind === 'text' ? { type: 'text-delta', id, delta } : { type: 'reasoning-delta', id, delta })
  }
}

function startedTool(startedAt: string, messageId: string, owner: string | null): ToolState {
  return {
    title: '',
    toolKind: 'other',
    status: 'pending',
    rawInput: null,
    content: [],
    output: '',
    terminal: null,
    durationMs: null,
    startedAt,
    subagent: undefined,
    owner,
    messageId,
    created: false,
    sentInput: '',
    child: undefined,
    sent: null,
  }
}

function userMessage(event: TranscriptEventOf<'user'>, attachmentUrl: (id: string) => string): MishuMessage {
  const files = event.files ?? []
  const parts: MishuMessage['parts'] = [
    ...event.images.map((image) => ({ type: 'file' as const, mediaType: image.mimeType, url: attachmentUrl(image.id) })),
    ...files.map((file) => ({ type: 'file' as const, mediaType: file.mimeType, url: attachmentUrl(file.id), filename: file.name })),
    ...(event.text === '' && event.images.length + files.length > 0 ? [] : [{ type: 'text' as const, text: event.text }]),
  ]
  const metadata: MishuMetadata = {
    at: event.ts,
    ...(event.origin === undefined ? {} : { origin: event.origin }),
    ...(event.actionSummary === undefined ? {} : { actionSummary: event.actionSummary }),
    ...(event.mentions === undefined || event.mentions.length === 0 ? {} : { mentions: event.mentions }),
    ...(event.images.length === 0 ? {} : { images: event.images }),
    ...(files.length === 0 ? {} : { files }),
    ...(event.replayed === true ? { replayed: true as const } : {}),
  }
  return { id: event.id, role: 'user', parts, metadata }
}

function steeringParts(message: MishuMessage): Extract<MishuChunk, { type: 'steering-message' }>['parts'] {
  const parts = message.parts.filter((part): part is SteeringPart => part.type === 'text' || part.type === 'file')
  const [first, ...rest] = parts
  return first === undefined ? [] : [{ ...first, providerMetadata: mishuMetadata(message.metadata ?? {}) }, ...rest]
}

const initialMeta: EventMeta = {
  run: { state: 'idle', stopReason: null },
  permissions: [],
  title: null,
  usage: null,
  commands: [],
  turnEnds: [],
  lastSeq: -1,
}

export class EventTranslator {
  readonly #attachmentUrl: (id: string) => string
  #meta: EventMeta = initialMeta
  #out: Emission[] = []
  #open: OpenMessage | null = null
  #messages = 0
  #problems = 0
  readonly #tools = new Map<string, ToolState>()
  readonly #children = new Map<string, Child>()
  readonly #requests = new Map<string, { readonly toolCallId: string | null }>()
  readonly #dataHome = new Map<string, string>()
  readonly #surfaces = new Map<string, { live: Surface | null; generation: number }>()
  #lastError: { readonly id: string; readonly data: ErrorData } | null = null

  constructor(options: TranslatorOptions) {
    this.#attachmentUrl = options.attachmentUrl
  }

  get meta(): EventMeta {
    return this.#meta
  }

  get running(): boolean {
    return this.#meta.run.state === 'running'
  }

  get messageCount(): number {
    return this.#messages
  }

  push(event: TranscriptEvent): Emission[] {
    if (event.seq <= this.#meta.lastSeq) return []
    this.#out = []
    this.#apply(event)
    this.#noteLateChild(event)
    this.#flushChildren()
    this.#meta = { ...this.#meta, lastSeq: event.seq }
    return this.#out
  }

  problem(message: string): Emission[] {
    this.#out = []
    this.#problems += 1
    const id = `problem-${String(this.#problems)}`
    this.#ensureOpen(`problem-${String(this.#problems)}`)
    this.#top(this.#dataChunk('error', id, { message }))
    return this.#out
  }

  #apply(event: TranscriptEvent): void {
    switch (event.kind) {
      case 'user':
        this.#user(event)
        break
      case 'assistant.delta':
        this.#assistantDelta(event)
        break
      case 'assistant':
        this.#assistant(event)
        break
      case 'reasoning.delta':
        this.#reasoning(event)
        break
      case 'tool.start':
        this.#toolStart(event)
        break
      case 'tool.update':
        this.#toolUpdate(event)
        break
      case 'tool.end':
        this.#toolEnd(event)
        break
      case 'plan':
        this.#plan(event)
        break
      case 'permission.request':
        this.#permissionRequest(event)
        break
      case 'permission.resolved':
        this.#permissionResolved(event)
        break
      case 'status':
        this.#status(event)
        break
      case 'title':
        this.#meta = { ...this.#meta, title: event.text }
        break
      case 'usage':
        this.#meta = { ...this.#meta, usage: { used: event.used, size: event.size } }
        break
      case 'commands':
        this.#meta = { ...this.#meta, commands: event.commands }
        break
      case 'ui':
        this.#ui(event)
        break
      case 'checkpoint':
        this.#checkpoint(event)
        break
      case 'branch':
        this.#ensureOpen(`a-${String(event.seq)}`)
        this.#top(this.#dataChunk('branch', `branch-${String(event.seq)}`, { from: event.from, fromTitle: event.fromTitle, beforeUserId: event.beforeUserId, context: event.context, filesRestored: event.filesRestored, ...(event.notice === undefined ? {} : { notice: event.notice }) }))
        break
      case 'imported':
        this.#ensureOpen(`a-${String(event.seq)}`)
        this.#top(this.#dataChunk('imported', `imported-${String(event.seq)}`, { agent: event.agent, messages: event.messages, ...(event.lastActivity === undefined ? {} : { lastActivity: event.lastActivity }) }))
        break
      case 'error':
        this.#error(event)
        break
      case 'queued':
      case 'unsent':
        break
    }
  }

  #dataChunk<K extends 'plan' | 'permission' | 'ui' | 'error' | 'checkpoint' | 'branch' | 'imported' | 'terminal'>(name: K, id: string, data: MishuDataParts[K]): MishuChunk {
    return { type: `data-${name}`, id, data } as MishuChunk
  }

  #ensureOpen(id: string): OpenMessage {
    if (this.#open !== null) return this.#open
    const turn = this.running
    const lane = new Lane((chunk) => { this.#emitTop(chunk) })
    this.#open = { id, turn, lane }
    this.#messages += 1
    this.#out.push({ kind: 'chunk', chunk: { type: 'start', messageId: id }, turn })
    return this.#open
  }

  #emitTop(chunk: MishuChunk): void {
    if (this.#open !== null) this.#out.push({ kind: 'chunk', chunk, turn: this.#open.turn })
  }

  #top(chunk: MishuChunk): void {
    const open = this.#open
    if (open === null) return
    const keeps = this.#lastError !== null && chunk.type === 'data-error' && 'id' in chunk && chunk.id === this.#lastError.id
    if (!keeps) this.#lastError = null
    open.lane.close()
    this.#emitTop(chunk)
  }

  #closeOpen(finish: { readonly outcome: TurnOutcome; readonly endedAt: string } | null): void {
    const open = this.#open
    if (open === null) return
    open.lane.close()
    for (const [parent, child] of this.#children) {
      if (!this.#owns(parent, open.id)) continue
      child.lane.close()
      child.dirty = true
    }
    this.#flushChildren()
    const reason = finish === null ? undefined : finish.outcome === 'cancelled' ? 'interrupted' as const : finish.outcome === 'failed' ? 'error' as const : 'stop' as const
    this.#emitTop({ type: 'finish', ...(reason === undefined ? {} : { finishReason: reason }), ...(finish === null ? {} : { messageMetadata: { outcome: finish.outcome, endedAt: finish.endedAt } }) })
    this.#open = null
    this.#lastError = null
    if (open.turn) this.#out.push({ kind: 'end' })
  }

  #owns(parent: string, messageId: string): boolean {
    return this.#tools.get(parent)?.messageId === messageId
  }

  #user(event: TranscriptEventOf<'user'>): void {
    const message = userMessage(event, this.#attachmentUrl)
    if (this.running) {
      const open = this.#ensureOpen(`a-${String(event.seq)}`)
      open.lane.close()
      this.#top({ type: 'steering-message', id: event.id, parts: steeringParts(message) })
      return
    }
    this.#closeOpen(null)
    this.#messages += 1
    this.#out.push({ kind: 'user', message })
  }

  #laneFor(parent: string | undefined, event: TranscriptEvent): { readonly lane: Lane; readonly parent: string | null } {
    if (parent !== undefined && this.#tools.has(parent)) return { lane: this.#child(parent).lane, parent }
    return { lane: this.#ensureOpen(`a-${String(event.seq)}`).lane, parent: null }
  }

  #assistantDelta(event: TranscriptEventOf<'assistant.delta'>): void {
    const target = this.#laneFor(event.parentToolCallId, event)
    target.lane.text(event.messageId, event.text)
  }

  #assistant(event: TranscriptEventOf<'assistant'>): void {
    const target = this.#laneFor(event.parentToolCallId, event)
    target.lane.final(event.messageId, event.text)
  }

  #reasoning(event: TranscriptEventOf<'reasoning.delta'>): void {
    const target = this.#laneFor(event.parentToolCallId, event)
    target.lane.reasoning(event.messageId, event.text)
  }

  #child(parent: string): Child {
    const known = this.#children.get(parent)
    if (known !== undefined) return known
    const builder = new MessageBuilder(emptyMessage(`child-${parent}`))
    const created: Child = { builder, lane: new Lane((chunk) => { builder.apply(chunk); this.#markDirty(parent) }), dirty: false }
    this.#children.set(parent, created)
    return created
  }

  #markDirty(parent: string): void {
    const child = this.#children.get(parent)
    if (child !== undefined) child.dirty = true
  }

  #flushChildren(): void {
    for (let round = 0; round < 8; round++) {
      const dirty = [...this.#children].filter(([, child]) => child.dirty)
      if (dirty.length === 0) return
      for (const [parent, child] of dirty) {
        child.dirty = false
        const tool = this.#tools.get(parent)
        if (tool === undefined || !tool.created) continue
        tool.child = child.builder.message
        this.#sendOutput(parent, tool)
      }
    }
  }

  #toolMeta(tool: ToolState): ToolMeta {
    return {
      startedAt: tool.startedAt,
      status: tool.status,
      ...(tool.durationMs === null ? {} : { durationMs: tool.durationMs }),
      ...(tool.subagent === undefined ? {} : { subagent: tool.subagent }),
      ...(tool.status === 'failed' ? { failed: { content: tool.content, ...(tool.child === undefined ? {} : { child: tool.child }) } } : {}),
    }
  }

  #deliver(tool: ToolState, chunks: readonly MishuChunk[]): void {
    if (tool.owner !== null) {
      const child = this.#child(tool.owner)
      for (const chunk of chunks) child.builder.apply(chunk)
      child.dirty = true
      return
    }
    if (this.#open !== null && this.#open.id === tool.messageId) {
      for (const chunk of chunks) this.#emitTop(chunk)
      return
    }
    this.#out.push({ kind: 'patch', messageId: tool.messageId, chunks })
  }

  #create(toolCallId: string, tool: ToolState): void {
    const meta = asToolMetadata(this.#toolMeta(tool))
    if (tool.owner === null) {
      this.#top({ type: 'tool-input-start', toolCallId, toolName: tool.toolKind, dynamic: true, title: tool.title, toolMetadata: meta })
      this.#top({ type: 'tool-input-available', toolCallId, toolName: tool.toolKind, dynamic: true, title: tool.title, toolMetadata: meta, input: tool.rawInput })
    } else {
      const child = this.#child(tool.owner)
      child.lane.close()
      child.builder.apply({ type: 'tool-input-start', toolCallId, toolName: tool.toolKind, dynamic: true, title: tool.title, toolMetadata: meta })
      child.builder.apply({ type: 'tool-input-available', toolCallId, toolName: tool.toolKind, dynamic: true, title: tool.title, toolMetadata: meta, input: tool.rawInput })
      child.dirty = true
    }
    tool.created = true
    tool.sentInput = JSON.stringify(tool.rawInput ?? null)
  }

  #outputChunk(toolCallId: string, tool: ToolState): MishuChunk {
    const meta = asToolMetadata(this.#toolMeta(tool))
    if (tool.status === 'failed') return { type: 'tool-output-error', toolCallId, dynamic: true, errorText: tool.output, toolMetadata: meta }
    const output: ToolOutput = { status: tool.status, content: tool.content, output: tool.output, ...(tool.child === undefined ? {} : { child: tool.child }) }
    return { type: 'tool-output-available', toolCallId, dynamic: true, output, preliminary: tool.status !== 'completed', toolMetadata: meta }
  }

  #sendOutput(toolCallId: string, tool: ToolState): void {
    if (!tool.created) return
    const sent = tool.sent
    if (sent !== null && sent.status === tool.status && sent.content === tool.content && sent.output === tool.output && sent.durationMs === tool.durationMs && sent.subagent === tool.subagent && sent.child === tool.child) return
    tool.sent = { status: tool.status, content: tool.content, output: tool.output, durationMs: tool.durationMs, subagent: tool.subagent, child: tool.child }
    this.#deliver(tool, [this.#outputChunk(toolCallId, tool)])
  }

  #sendInput(toolCallId: string, tool: ToolState): void {
    const input = JSON.stringify(tool.rawInput ?? null)
    if (input === tool.sentInput) return
    tool.sentInput = input
    const meta = asToolMetadata(this.#toolMeta(tool))
    tool.sent = null
    this.#deliver(tool, [{ type: 'tool-input-available', toolCallId, toolName: tool.toolKind, dynamic: true, title: tool.title, toolMetadata: meta, input: tool.rawInput }])
  }

  #ownerOf(parent: string | undefined, toolCallId: string): string | null {
    return parent !== undefined && parent !== toolCallId && this.#tools.has(parent) ? parent : null
  }

  #tool(toolCallId: string, event: TranscriptEvent, parent?: string): ToolState {
    const known = this.#tools.get(toolCallId)
    if (known !== undefined) return known
    const owner = this.#ownerOf(parent, toolCallId)
    const messageId = owner === null ? this.#ensureOpen(`a-${String(event.seq)}`).id : (this.#tools.get(owner)?.messageId ?? '')
    const created = startedTool(event.ts, messageId, owner)
    this.#tools.set(toolCallId, created)
    return created
  }

  #toolStart(event: TranscriptEventOf<'tool.start'>): void {
    const tool = this.#tool(event.toolCallId, event, event.parentToolCallId)
    tool.title = event.title
    tool.toolKind = event.toolKind
    tool.rawInput = event.rawInput
    if (tool.status === 'pending') tool.status = 'in_progress'
    if (!tool.created) {
      this.#create(event.toolCallId, tool)
      return
    }
    tool.sentInput = ''
    this.#sendInput(event.toolCallId, tool)
    this.#sendOutput(event.toolCallId, tool)
  }

  #toolUpdate(event: TranscriptEventOf<'tool.update'>): void {
    const tool = this.#tool(event.toolCallId, event)
    if (!tool.created) this.#create(event.toolCallId, tool)
    tool.status = event.status
    if (event.rawInput !== undefined) tool.rawInput = event.rawInput
    if (event.content.length > 0) tool.content = event.content
    if (event.output !== undefined) tool.output = event.output
    if (event.subagent !== undefined) tool.subagent = { ...tool.subagent, ...event.subagent }
    if (event.terminal !== undefined) {
      const data = `${tool.terminal?.data ?? ''}${event.terminal.data ?? ''}`
      tool.terminal = { data: data.length > MAX_TERMINAL_CHARS ? data.slice(data.length - MAX_TERMINAL_CHARS) : data, exit: event.terminal.exit ?? tool.terminal?.exit ?? null }
      this.#sendTerminal(event.toolCallId, tool, tool.terminal)
    }
    this.#sendInput(event.toolCallId, tool)
    this.#sendOutput(event.toolCallId, tool)
  }

  #sendTerminal(toolCallId: string, tool: ToolState, data: TerminalData): void {
    const chunk = this.#dataChunk('terminal', toolCallId, data)
    const key = `terminal:${toolCallId}`
    if (tool.owner !== null) {
      const child = this.#child(tool.owner)
      if (!this.#dataHome.has(key)) child.lane.close()
      child.builder.apply(chunk)
      this.#dataHome.set(key, tool.messageId)
      child.dirty = true
      return
    }
    if (!this.#dataHome.has(key)) {
      this.#dataHome.set(key, tool.messageId)
      if (this.#open !== null && this.#open.id === tool.messageId) this.#open.lane.close()
    }
    this.#deliver(tool, [chunk])
  }

  #toolEnd(event: TranscriptEventOf<'tool.end'>): void {
    const tool = this.#tool(event.toolCallId, event)
    if (!tool.created) this.#create(event.toolCallId, tool)
    tool.status = event.ok ? 'completed' : 'failed'
    tool.output = event.output
    tool.durationMs = event.durationMs
    this.#sendOutput(event.toolCallId, tool)
  }

  #dataTarget(key: string): string | undefined {
    return this.#dataHome.get(key)
  }

  #putData(name: 'plan' | 'ui', id: string, data: PlanData | UiData, parent: string | undefined, event: TranscriptEvent): void {
    const chunk = this.#dataChunk(name, id, data)
    if (parent !== undefined && this.#tools.has(parent)) {
      const child = this.#child(parent)
      child.builder.apply(chunk)
      child.dirty = true
      return
    }
    const key = `${name}:${id}`
    const home = this.#dataTarget(key)
    if (home !== undefined && this.#open?.id !== home) {
      this.#out.push({ kind: 'patch', messageId: home, chunks: [chunk] })
      return
    }
    const open = this.#ensureOpen(`a-${String(event.seq)}`)
    if (home === undefined) {
      this.#dataHome.set(key, open.id)
      this.#top(chunk)
    } else this.#emitTop(chunk)
  }

  #plan(event: TranscriptEventOf<'plan'>): void {
    const data: PlanData = { turn: this.#meta.turnEnds.length, entries: event.entries.map(({ content, status }) => ({ content, status })) }
    this.#putData('plan', event.parentToolCallId === undefined ? 'plan' : `plan:${event.parentToolCallId}`, data, event.parentToolCallId, event)
  }

  #ui(event: TranscriptEventOf<'ui'>): void {
    const lifecycle = event.messages.findLast((message) => messageKeyOf(message) === 'deleteSurface' || messageKeyOf(message) === 'createSurface')
    const deleting = lifecycle !== undefined && messageKeyOf(lifecycle) === 'deleteSurface'
    const slot = this.#surfaces.get(event.surfaceId) ?? { live: null, generation: -1 }
    const live = slot.live !== null && !slot.live.data.deleted ? slot.live : null
    if (live !== null) {
      const data: UiData = { ...live.data, messages: [...live.data.messages, ...event.messages], deleted: deleting }
      slot.live = { partId: live.partId, data }
      this.#surfaces.set(event.surfaceId, slot)
      this.#putData('ui', live.partId, data, undefined, event)
      return
    }
    if (!event.messages.some((message) => messageKeyOf(message) === 'createSurface')) return
    const generation = slot.generation + 1
    const placement: UiPlacement = event.placement ?? 'inline'
    const data: UiData = { surfaceId: event.surfaceId, since: event.seq, messages: event.messages, placement, deleted: deleting }
    const partId = generation === 0 ? event.surfaceId : `${event.surfaceId}#${String(generation)}`
    this.#surfaces.set(event.surfaceId, { live: { partId, data }, generation })
    this.#putData('ui', partId, data, undefined, event)
  }

  #error(event: TranscriptEventOf<'error'>): void {
    const id = `error-${String(event.seq)}`
    const data: ErrorData = {
      message: event.message,
      ...(event.messageId === undefined ? {} : { replaces: event.messageId }),
      ...(event.notices === undefined ? {} : { notices: event.notices }),
      ...(event.retry?.action === 'pick-model' ? { pickModel: true as const } : {}),
    }
    this.#ensureOpen(`a-${String(event.seq)}`)
    this.#top(this.#dataChunk('error', id, data))
    this.#lastError = { id, data }
  }

  #checkpoint(event: TranscriptEventOf<'checkpoint'>): void {
    this.#out.push({ kind: 'snapshot', userId: event.userId, snapshot: event.snapshot !== null })
    this.#ensureOpen(`a-${String(event.seq)}`)
    this.#top({ type: 'data-checkpoint', id: event.userId, data: { userId: event.userId, snapshot: event.snapshot !== null, ...(event.why === undefined ? {} : { why: event.why }) } })
  }

  #permissionRequest(event: TranscriptEventOf<'permission.request'>): void {
    if (this.#meta.permissions.some((pending) => pending.requestId === event.requestId)) return
    const pending: PendingPermission = { requestId: event.requestId, title: event.title, options: event.options, toolCallId: event.toolCallId ?? null }
    this.#meta = { ...this.#meta, permissions: [...this.#meta.permissions, pending] }
    const tool = event.toolCallId === undefined ? undefined : this.#tools.get(event.toolCallId)
    this.#requests.set(event.requestId, { toolCallId: tool === undefined ? null : (event.toolCallId ?? null) })
    if (tool !== undefined && event.toolCallId !== undefined && tool.created) {
      this.#deliver(tool, [{ type: 'tool-approval-request', approvalId: event.requestId, toolCallId: event.toolCallId, approvalDescriptor: { title: event.title, options: event.options } }])
      return
    }
    this.#ensureOpen(`a-${String(event.seq)}`)
    this.#top(this.#dataChunk('permission', event.requestId, { requestId: event.requestId, title: event.title, options: event.options, outcome: null }))
  }

  #permissionResolved(event: TranscriptEventOf<'permission.resolved'>): void {
    const pending = this.#meta.permissions.find((candidate) => candidate.requestId === event.requestId)
    this.#meta = { ...this.#meta, permissions: this.#meta.permissions.filter((candidate) => candidate.requestId !== event.requestId) }
    const request = this.#requests.get(event.requestId)
    this.#requests.delete(event.requestId)
    if (request === undefined || pending === undefined) return
    const kind = event.outcome.outcome === 'selected' ? event.outcome.kind : 'cancelled'
    const approved = kind.startsWith('allow')
    const tool = request.toolCallId === null ? undefined : this.#tools.get(request.toolCallId)
    if (tool !== undefined && request.toolCallId !== null) {
      this.#deliver(tool, [
        { type: 'tool-approval-response', approvalId: event.requestId, approved, reason: kind },
        ...(approved ? [] : [{ type: 'tool-output-denied' as const, toolCallId: request.toolCallId }]),
      ])
      return
    }
    this.#ensureOpen(`a-${String(event.seq)}`)
    this.#top(this.#dataChunk('permission', event.requestId, { requestId: event.requestId, title: pending.title, options: pending.options, outcome: kind }))
  }

  #noteLateChild(event: TranscriptEvent): void {
    const parent = 'parentToolCallId' in event ? event.parentToolCallId : undefined
    const last = this.#meta.turnEnds.at(-1)
    if (parent === undefined || last === undefined || last.lateToolCalls.includes(parent) || !this.#tools.has(parent)) return
    this.#meta = { ...this.#meta, turnEnds: [...this.#meta.turnEnds.slice(0, -1), { ...last, lateToolCalls: [...last.lateToolCalls, parent] }] }
  }

  #status(event: TranscriptEventOf<'status'>): void {
    const { status } = event
    if (status.state === 'running') {
      if (this.running) return
      this.#closeOpen(null)
      const run: RunState = { state: 'running', since: event.ts }
      this.#meta = { ...this.#meta, run }
      return
    }
    const open = this.#open
    if (open !== null && status.stopReason === 'failed' && this.#lastError !== null) {
      this.#emitTop(this.#dataChunk('error', this.#lastError.id, { ...this.#lastError.data, endedTurn: true }))
    }
    if (open === null && this.running) this.#out.push({ kind: 'end' })
    this.#closeOpen({ outcome: status.stopReason, endedAt: event.ts })
    const end: TurnEnd = { at: event.ts, messages: this.#messages, outcome: status.stopReason, lateToolCalls: [] }
    this.#meta = { ...this.#meta, run: { state: 'idle', stopReason: status.stopReason }, turnEnds: [...this.#meta.turnEnds, end] }
  }
}
