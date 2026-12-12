import { messageKeyOf } from '@mishu/protocol'
import type { ActionSummary, AgentCommand, AgentId, BranchContext, FileAttachment, ImageAttachment, PermissionOptionKind, SubagentFacts, TerminalExit, ToolContent, ToolKind, ToolStatus, ToolTerminal, TranscriptEvent, TurnOutcome, UiMessage, UiPlacement, UserOrigin } from '@mishu/protocol'

export interface UserBlock {
  readonly type: 'user'
  readonly id: string
  readonly text: string
  readonly at: string
  readonly origin?: UserOrigin
  readonly actionSummary?: ActionSummary
  readonly images?: readonly ImageAttachment[]
  readonly files?: readonly FileAttachment[]
  readonly mentions?: readonly string[]
  readonly snapshot?: boolean
  readonly replayed?: true
}

export interface BranchBlock {
  readonly type: 'branch'
  readonly from: string
  readonly fromTitle: string
  readonly beforeUserId: string
  readonly context: BranchContext
  readonly filesRestored: boolean
  readonly notice?: string
}

export interface ImportedBlock {
  readonly type: 'imported'
  readonly agent: AgentId
  readonly messages: number
  readonly lastActivity?: string
}

export interface AssistantBlock {
  readonly parent?: string
  readonly type: 'assistant'
  readonly messageId: string
  readonly text: string
  readonly streaming: boolean
}

export interface ReasoningBlock {
  readonly parent?: string
  readonly type: 'reasoning'
  readonly messageId: string
  readonly text: string
  readonly streaming: boolean
}

const MAX_TERMINAL_CHARS = 1_000_000

export interface TerminalOutput {
  readonly data: string
  readonly exit: TerminalExit | null
}

export interface ToolBlock {
  readonly parent?: string
  readonly type: 'tool'
  readonly toolCallId: string
  readonly title: string
  readonly toolKind: ToolKind
  readonly status: ToolStatus
  readonly rawInput: unknown
  readonly content: readonly ToolContent[]
  readonly output: string
  readonly terminal: TerminalOutput | null
  readonly durationMs: number | null
  readonly startedAt: string
  readonly subagent?: SubagentFacts
}

export interface PlanBlock {
  readonly parent?: string
  readonly type: 'plan'
  readonly turn: number
  readonly entries: readonly { readonly content: string; readonly status: 'pending' | 'in_progress' | 'completed' }[]
}

export interface ErrorBlock {
  readonly type: 'error'
  readonly message: string
  readonly endedTurn?: true
  readonly notices?: readonly string[]
  readonly pickModel?: true
}

export interface UiBlock {
  readonly type: 'ui'
  readonly since: number
  readonly surfaceId: string
  readonly messages: readonly UiMessage[]
  readonly placement: UiPlacement
  readonly deleted: boolean
}

export type Block = UserBlock | AssistantBlock | ReasoningBlock | ToolBlock | PlanBlock | ErrorBlock | BranchBlock | ImportedBlock | UiBlock

export interface PendingPermission {
  readonly requestId: string
  readonly title: string
  readonly options: readonly { readonly optionId: string; readonly name: string; readonly kind: PermissionOptionKind }[]
  readonly toolCallId: string | null
}

export type RunState =
  | { readonly state: 'idle'; readonly stopReason: TurnOutcome | null }
  | { readonly state: 'running'; readonly since: string }

export interface TurnEnd {
  readonly at: string
  readonly blocks: number
  readonly outcome: TurnOutcome
}

export interface ConversationState {
  readonly blocks: readonly Block[]
  readonly turnEnds: readonly TurnEnd[]
  readonly lastSeq: number
  readonly run: RunState
  readonly permissions: readonly PendingPermission[]
  readonly title: string | null
  readonly usage: { readonly used: number; readonly size: number } | null
  readonly commands: readonly AgentCommand[]
  readonly synced: boolean
  readonly syncs: number
}

export type ConversationAction =
  | { readonly type: 'event'; readonly event: TranscriptEvent }
  | { readonly type: 'events'; readonly events: readonly TranscriptEvent[] }
  | { readonly type: 'reset' }
  | { readonly type: 'restore'; readonly state: ConversationState }
  | { readonly type: 'synced' }
  | { readonly type: 'problem'; readonly message: string }

export const initialConversation: ConversationState = {
  blocks: [],
  turnEnds: [],
  lastSeq: -1,
  run: { state: 'idle', stopReason: null },
  permissions: [],
  title: null,
  usage: null,
  commands: [],
  synced: false,
  syncs: 0,
}

const parentOf = (parent: string | undefined) => (parent === undefined ? {} : { parent })

function indexOfMessage(blocks: readonly Block[], type: 'assistant' | 'reasoning', messageId: string): number {
  return blocks.findLastIndex((block) => block.type === type && block.messageId === messageId)
}

function indexOfTool(blocks: readonly Block[], toolCallId: string): number {
  return blocks.findLastIndex((block) => block.type === 'tool' && block.toolCallId === toolCallId)
}

function replaceAt(blocks: readonly Block[], index: number, block: Block): Block[] {
  const copy = blocks.slice()
  copy[index] = block
  return copy
}

function appendDelta(
  blocks: readonly Block[],
  type: 'assistant' | 'reasoning',
  messageId: string,
  text: string,
  parent: string | undefined,
): Block[] {
  const index = indexOfMessage(blocks, type, messageId)
  const existing = blocks[index]
  if (existing?.type === type) return replaceAt(blocks, index, { ...existing, text: existing.text + text, streaming: true })
  return [...blocks, { type, messageId, text, streaming: true, ...parentOf(parent) }]
}

function stopStreaming(blocks: readonly Block[]): readonly Block[] {
  if (!blocks.some((block) => (block.type === 'assistant' || block.type === 'reasoning') && block.streaming)) return blocks
  return blocks.map((block) =>
    (block.type === 'assistant' || block.type === 'reasoning') && block.streaming ? { ...block, streaming: false } : block,
  )
}

function markFailedTurn(blocks: readonly Block[], outcome: TurnOutcome): readonly Block[] {
  const last = blocks.at(-1)
  if (outcome !== 'failed' || last?.type !== 'error') return blocks
  return [...blocks.slice(0, -1), { ...last, endedTurn: true }]
}

function withTerminal(previous: TerminalOutput | null, update: ToolTerminal): TerminalOutput {
  const data = `${previous?.data ?? ''}${update.data ?? ''}`
  return { data: data.length > MAX_TERMINAL_CHARS ? data.slice(data.length - MAX_TERMINAL_CHARS) : data, exit: update.exit ?? previous?.exit ?? null }
}

function emptyTool(toolCallId: string, startedAt: string): ToolBlock {
  return {
    type: 'tool',
    toolCallId,
    title: '',
    toolKind: 'other',
    status: 'pending',
    rawInput: null,
    content: [],
    output: '',
    terminal: null,
    durationMs: null,
    startedAt,
  }
}

function updateTool(blocks: readonly Block[], toolCallId: string, at: string, change: (tool: ToolBlock) => ToolBlock): Block[] {
  const index = indexOfTool(blocks, toolCallId)
  const existing = blocks[index]
  if (existing?.type === 'tool') return replaceAt(blocks, index, change(existing))
  return [...blocks, change(emptyTool(toolCallId, at))]
}

function applyUi(blocks: readonly Block[], seq: number, surfaceId: string, messages: readonly UiMessage[], placement: UiPlacement | undefined): readonly Block[] {
  const lifecycle = messages.findLast((message) => messageKeyOf(message) === 'deleteSurface' || messageKeyOf(message) === 'createSurface')
  const deleting = lifecycle !== undefined && messageKeyOf(lifecycle) === 'deleteSurface'
  const index = blocks.findLastIndex((block) => block.type === 'ui' && block.surfaceId === surfaceId && !block.deleted)
  const live = blocks[index]
  if (live?.type === 'ui') return replaceAt(blocks, index, { ...live, messages: [...live.messages, ...messages], deleted: deleting })
  if (!messages.some((message) => messageKeyOf(message) === 'createSurface')) return blocks
  return [...blocks, { type: 'ui', since: seq, surfaceId, messages, placement: placement ?? 'inline', deleted: deleting }]
}

function applyEvent(state: ConversationState, event: TranscriptEvent): ConversationState {
  const { blocks } = state
  switch (event.kind) {
    case 'user':
      return { ...state, blocks: [...blocks, { type: 'user', id: event.id, text: event.text, at: event.ts, ...(event.replayed === true ? { replayed: true as const } : {}), ...(event.origin ? { origin: event.origin } : {}), ...(event.actionSummary ? { actionSummary: event.actionSummary } : {}), ...(event.images.length > 0 ? { images: event.images } : {}), ...(event.files === undefined || event.files.length === 0 ? {} : { files: event.files }), ...(event.mentions === undefined || event.mentions.length === 0 ? {} : { mentions: event.mentions }) }] }
    case 'assistant.delta':
      return { ...state, blocks: appendDelta(blocks, 'assistant', event.messageId, event.text, event.parentToolCallId) }
    case 'reasoning.delta':
      return { ...state, blocks: appendDelta(blocks, 'reasoning', event.messageId, event.text, event.parentToolCallId) }
    case 'assistant': {
      const index = indexOfMessage(blocks, 'assistant', event.messageId)
      const complete: AssistantBlock = { type: 'assistant', messageId: event.messageId, text: event.text, streaming: false, ...parentOf(event.parentToolCallId) }
      return { ...state, blocks: index < 0 ? [...blocks, complete] : replaceAt(blocks, index, complete) }
    }
    case 'tool.start':
      return {
        ...state,
        blocks: updateTool(blocks, event.toolCallId, event.ts, (tool) => ({
          ...tool,
          title: event.title,
          toolKind: event.toolKind,
          rawInput: event.rawInput,
          ...parentOf(event.parentToolCallId),
          status: tool.status === 'pending' ? 'in_progress' : tool.status,
        })),
      }
    case 'tool.update':
      return {
        ...state,
        blocks: updateTool(blocks, event.toolCallId, event.ts, (tool) => ({
          ...tool,
          status: event.status,
          rawInput: event.rawInput === undefined ? tool.rawInput : event.rawInput,
          content: event.content.length > 0 ? event.content : tool.content,
          output: event.output ?? tool.output,
          terminal: event.terminal === undefined ? tool.terminal : withTerminal(tool.terminal, event.terminal),
          ...(event.subagent === undefined ? {} : { subagent: { ...tool.subagent, ...event.subagent } }),
        })),
      }
    case 'tool.end':
      return {
        ...state,
        blocks: updateTool(blocks, event.toolCallId, event.ts, (tool) => ({
          ...tool,
          status: event.ok ? 'completed' : 'failed',
          output: event.output,
          durationMs: event.durationMs,
        })),
      }
    case 'plan': {
      const plan: PlanBlock = { type: 'plan', turn: state.turnEnds.length, entries: event.entries, ...parentOf(event.parentToolCallId) }
      const index = blocks.findLastIndex((block) => block.type === 'plan' && block.parent === event.parentToolCallId)
      return { ...state, blocks: index < 0 ? [...blocks, plan] : replaceAt(blocks, index, plan) }
    }
    case 'permission.request':
      if (state.permissions.some((pending) => pending.requestId === event.requestId)) return state
      return {
        ...state,
        permissions: [
          ...state.permissions,
          { requestId: event.requestId, title: event.title, options: event.options, toolCallId: event.toolCallId ?? null },
        ],
      }
    case 'permission.resolved':
      return { ...state, permissions: state.permissions.filter((pending) => pending.requestId !== event.requestId) }
    case 'status':
      return event.status.state === 'running'
        ? { ...state, run: state.run.state === 'running' ? state.run : { state: 'running', since: event.ts } }
        : {
            ...state,
            run: { state: 'idle', stopReason: event.status.stopReason },
            blocks: markFailedTurn(stopStreaming(blocks), event.status.stopReason),
            turnEnds: [...state.turnEnds, { at: event.ts, blocks: blocks.length, outcome: event.status.stopReason }],
          }
    case 'title':
      return { ...state, title: event.text }
    case 'usage':
      return { ...state, usage: { used: event.used, size: event.size } }
    case 'error': {
      const failure: ErrorBlock = {
        type: 'error',
        message: event.message,
        ...(event.notices === undefined ? {} : { notices: event.notices }),
        ...(event.retry?.action === 'pick-model' ? { pickModel: true as const } : {}),
      }
      const index = event.messageId === undefined ? -1 : indexOfMessage(blocks, 'assistant', event.messageId)
      return { ...state, blocks: index < 0 ? [...blocks, failure] : replaceAt(blocks, index, failure) }
    }
    case 'commands':
      return { ...state, commands: event.commands }
    case 'checkpoint': {
      const index = blocks.findLastIndex((block) => block.type === 'user' && block.id === event.userId)
      const user = blocks[index]
      return user?.type === 'user' ? { ...state, blocks: replaceAt(blocks, index, { ...user, snapshot: event.snapshot !== null }) } : state
    }
    case 'branch':
      return {
        ...state,
        blocks: [...blocks, { type: 'branch', from: event.from, fromTitle: event.fromTitle, beforeUserId: event.beforeUserId, context: event.context, filesRestored: event.filesRestored, ...(event.notice === undefined ? {} : { notice: event.notice }) }],
      }
    case 'imported':
      return { ...state, blocks: [...blocks, { type: 'imported', agent: event.agent, messages: event.messages, ...(event.lastActivity === undefined ? {} : { lastActivity: event.lastActivity }) }] }
    case 'ui':
      return { ...state, blocks: applyUi(blocks, event.seq, event.surfaceId, event.messages, event.placement) }
    case 'queued':
    case 'unsent':
      return state
  }
}

export function conversationReducer(state: ConversationState, action: ConversationAction): ConversationState {
  switch (action.type) {
    case 'event':
      if (action.event.seq <= state.lastSeq) return state
      return { ...applyEvent(state, action.event), lastSeq: action.event.seq }
    case 'events':
      return action.events.reduce<ConversationState>((current, event) => conversationReducer(current, { type: 'event', event }), state)
    case 'reset':
      return state.syncs === 0 ? initialConversation : { ...initialConversation, syncs: state.syncs }
    case 'restore':
      return action.state
    case 'synced':
      return { ...state, synced: true, syncs: state.syncs + 1 }
    case 'problem':
      return { ...state, blocks: [...state.blocks, { type: 'error', message: action.message }] }
  }
}
