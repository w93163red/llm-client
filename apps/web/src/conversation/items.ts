import type { ActionSummary, AgentCommand, FileAttachment, ImageAttachment, UserOrigin } from '@mishu/protocol'
import { toolFacts } from '../chat/parts.ts'
import type { ToolFacts } from '../chat/parts.ts'
import type { BranchData, ErrorData, ImportedData, MishuMessage, MishuMetadata, MishuPart, PendingPermission, PlanData, RunState, TerminalData, ToolPart, TurnEnd as MessageTurnEnd, UiData } from '../chat/types.ts'

export interface UserItem {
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

export interface AssistantItem {
  readonly parent?: string
  readonly type: 'assistant'
  readonly key: string
  readonly messageId: string
  readonly text: string
  readonly streaming: boolean
}

type ReasoningPart = Extract<MishuPart, { type: 'reasoning' }>
type PlanPart = Extract<MishuPart, { type: 'data-plan' }>

export interface ReasoningItem {
  readonly parent?: string
  readonly type: 'reasoning'
  readonly messageId: string
  readonly text: string
  readonly streaming: boolean
  readonly part: ReasoningPart
}

export interface ToolItem extends ToolFacts {
  readonly parent?: string
  readonly type: 'tool'
  readonly part: ToolPart
  readonly terminal: TerminalData | null
}

export interface PlanItem extends PlanData {
  readonly parent?: string
  readonly type: 'plan'
  readonly part: PlanPart
}

export type ErrorItem = Omit<ErrorData, 'replaces'> & { readonly type: 'error' }
export type BranchItem = BranchData & { readonly type: 'branch' }
export type ImportedItem = ImportedData & { readonly type: 'imported' }
export type UiItem = UiData & { readonly type: 'ui' }

export type Item = UserItem | AssistantItem | ReasoningItem | ToolItem | PlanItem | ErrorItem | BranchItem | ImportedItem | UiItem

export interface ItemTurnEnd {
  readonly at: string
  readonly items: number
  readonly outcome: MessageTurnEnd['outcome']
  readonly lateToolCalls: readonly string[]
}

interface Entry {
  readonly deps: readonly unknown[]
  readonly items: readonly Item[]
}

const NONE: readonly Item[] = []

const mishuOf = (part: { providerMetadata?: unknown }): MishuMetadata & { readonly id?: string } => ((part.providerMetadata as { mishu?: MishuMetadata & { id?: string } } | undefined)?.mishu ?? {})

const sameDeps = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((value, i) => value === b[i])

function memoized(cache: WeakMap<object, Entry>, key: object, deps: readonly unknown[], build: () => readonly Item[]): readonly Item[] {
  const held = cache.get(key)
  if (held !== undefined && sameDeps(held.deps, deps)) return held.items
  const items = build()
  cache.set(key, { deps, items })
  return items
}

const partCache = new WeakMap<object, Entry>()
const messageCache = new WeakMap<object, Entry>()

function userItem(id: string, text: string, meta: MishuMetadata): UserItem {
  return {
    type: 'user',
    id,
    text,
    at: meta.at ?? '',
    ...(meta.origin === undefined ? {} : { origin: meta.origin }),
    ...(meta.actionSummary === undefined ? {} : { actionSummary: meta.actionSummary }),
    ...(meta.images === undefined ? {} : { images: meta.images }),
    ...(meta.files === undefined ? {} : { files: meta.files }),
    ...(meta.mentions === undefined ? {} : { mentions: meta.mentions }),
    ...(meta.snapshot === undefined ? {} : { snapshot: meta.snapshot }),
    ...(meta.replayed === undefined ? {} : { replayed: meta.replayed }),
  }
}

const textOf = (parts: readonly { type: string; text?: string }[]): string => parts.flatMap((part) => (part.type === 'text' && part.text !== undefined ? [part.text] : [])).join('')

const parentOf = (parent: string | undefined) => (parent === undefined ? {} : { parent })

interface Context {
  readonly parts: readonly MishuPart[]
  readonly replaced: ReadonlySet<string>
  readonly terminals: ReadonlyMap<string, TerminalData>
  readonly snapshots: ReadonlyMap<string, boolean>
  readonly replyOrdinals: ReadonlyMap<MishuPart, number>
  readonly live: boolean
}

function replyOrdinals(parts: readonly MishuPart[]): Map<MishuPart, number> {
  const seen = new Map<string, number>()
  const ordinals = new Map<MishuPart, number>()
  for (const part of parts) {
    if (part.type !== 'text') continue
    const id = mishuOf(part).id ?? ''
    const ordinal = seen.get(id) ?? 0
    seen.set(id, ordinal + 1)
    ordinals.set(part, ordinal)
  }
  return ordinals
}

function contextOf(parts: readonly MishuPart[], live: boolean): Context {
  return {
    replyOrdinals: replyOrdinals(parts),
    parts,
    live,
    replaced: new Set(parts.flatMap((part) => (part.type === 'data-error' && part.data.replaces !== undefined ? [part.data.replaces] : []))),
    terminals: new Map(parts.flatMap((part) => (part.type === 'data-terminal' && part.id !== undefined ? [[part.id, part.data] as const] : []))),
    snapshots: new Map(parts.flatMap((part) => (part.type === 'data-checkpoint' ? [[part.data.userId, part.data.snapshot] as const] : []))),
  }
}

function itemsOfPart(part: MishuPart, context: Context, parent: string | undefined): readonly Item[] {
  switch (part.type) {
    case 'text': {
      const id = mishuOf(part).id ?? ''
      if (context.replaced.has(id)) return NONE
      const ordinal = context.replyOrdinals.get(part) ?? 0
      return memoized(partCache, part, [parent, part.text, part.state, ordinal], () => [{ type: 'assistant', key: ordinal === 0 ? id : `${id}:${String(ordinal)}`, messageId: id, text: part.text, streaming: part.state === 'streaming', ...parentOf(parent) }])
    }
    case 'reasoning':
      return memoized(partCache, part, [parent, part.text, part.state, context.live], () => [{ type: 'reasoning', messageId: part.id ?? '', text: part.text, streaming: context.live || part.state === 'streaming', part, ...parentOf(parent) }])
    case 'dynamic-tool': {
      const terminal = context.terminals.get(part.toolCallId)
      return memoized(partCache, part, [parent, terminal, context.live], () => {
        const facts = toolFacts(part)
        const tool: ToolItem = { ...facts, type: 'tool', part, terminal: terminal ?? null, ...parentOf(parent) }
        return facts.child === undefined ? [tool] : [tool, ...childItems(facts.child, facts.toolCallId, context.live)]
      })
    }
    case 'data-plan':
      return memoized(partCache, part, [parent], () => [{ type: 'plan', turn: part.data.turn, entries: part.data.entries, part, ...parentOf(parent) }])
    case 'data-error':
      return parent !== undefined ? NONE : memoized(partCache, part, [], () => [{
        type: 'error',
        message: part.data.message,
        ...(part.data.endedTurn === undefined ? {} : { endedTurn: part.data.endedTurn }),
        ...(part.data.notices === undefined ? {} : { notices: part.data.notices }),
        ...(part.data.pickModel === undefined ? {} : { pickModel: part.data.pickModel }),
      }])
    case 'data-branch':
      return memoized(partCache, part, [], () => [{
        type: 'branch',
        from: part.data.from,
        fromTitle: part.data.fromTitle,
        beforeUserId: part.data.beforeUserId,
        context: part.data.context,
        filesRestored: part.data.filesRestored,
        ...(part.data.notice === undefined ? {} : { notice: part.data.notice }),
      }])
    case 'data-imported':
      return memoized(partCache, part, [], () => [{
        type: 'imported',
        agent: part.data.agent,
        messages: part.data.messages,
        ...(part.data.lastActivity === undefined ? {} : { lastActivity: part.data.lastActivity }),
      }])
    case 'data-ui':
      return memoized(partCache, part, [], () => [{ type: 'ui', since: part.data.since, surfaceId: part.data.surfaceId, messages: part.data.messages, placement: part.data.placement, deleted: part.data.deleted }])
    case 'steering-message': {
      const first = part.parts[0]
      const meta = first === undefined ? {} : mishuOf(first)
      const snapshot = context.snapshots.get(part.id)
      return memoized(partCache, part, [snapshot], () => [userItem(part.id, textOf(part.parts), snapshot === undefined ? meta : { ...meta, snapshot })])
    }
    default:
      return NONE
  }
}

function childItems(message: MishuMessage, parent: string, live: boolean): readonly Item[] {
  return memoized(messageCache, message, [parent, live], () => {
    const context = contextOf(message.parts, live)
    return message.parts.flatMap((part) => itemsOfPart(part, context, parent))
  })
}

function itemsOfMessage(message: MishuMessage, live: boolean): readonly Item[] {
  return memoized(messageCache, message, [undefined, live], () => {
    if (message.role === 'user') return [userItem(message.id, textOf(message.parts), message.metadata ?? {})]
    const context = contextOf(message.parts, live)
    return message.parts.flatMap((part) => itemsOfPart(part, context, undefined))
  })
}

export interface ItemList {
  readonly items: readonly Item[]
  readonly turnEnds: readonly ItemTurnEnd[]
}

export function itemsOfMessages(messages: readonly MishuMessage[], run: RunState, turnEnds: readonly MessageTurnEnd[]): ItemList {
  const liveAt = run.state === 'running' ? messages.length - 1 : -1
  const perMessage = messages.map((message, index) => itemsOfMessage(message, index === liveAt && message.role === 'assistant'))
  const before = [0]
  for (const items of perMessage) before.push((before.at(-1) ?? 0) + items.length)
  return {
    items: perMessage.flat(),
    turnEnds: turnEnds.map((end) => ({ at: end.at, items: before[Math.min(end.messages, perMessage.length)] ?? 0, outcome: end.outcome, lateToolCalls: end.lateToolCalls })),
  }
}

export interface ConversationView extends ItemList {
  readonly lastSeq: number
  readonly run: RunState
  readonly permissions: readonly PendingPermission[]
  readonly title: string | null
  readonly usage: { readonly used: number; readonly size: number } | null
  readonly commands: readonly AgentCommand[]
  readonly synced: boolean
  readonly syncs: number
}
