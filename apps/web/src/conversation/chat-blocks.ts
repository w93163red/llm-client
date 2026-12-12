import { toolFacts } from '../chat/parts.ts'
import type { MishuMessage, MishuMetadata, MishuPart, PendingPermission, RunState, TerminalData, TurnEnd as ChatTurnEnd } from '../chat/types.ts'
import type { Block, ConversationState, TurnEnd } from './reducer.ts'

const mishuOf = (part: { providerMetadata?: unknown }): MishuMetadata & { readonly id?: string } => ((part.providerMetadata as { mishu?: MishuMetadata & { id?: string } } | undefined)?.mishu ?? {})

interface Entry {
  readonly deps: readonly unknown[]
  readonly blocks: readonly Block[]
}

const NONE: readonly Block[] = []

const sameDeps = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((value, i) => value === b[i])

function memoized(cache: WeakMap<object, Entry>, key: object, deps: readonly unknown[], build: () => readonly Block[]): readonly Block[] {
  const held = cache.get(key)
  if (held !== undefined && sameDeps(held.deps, deps)) return held.blocks
  const blocks = build()
  cache.set(key, { deps, blocks })
  return blocks
}

const partCache = new WeakMap<object, Entry>()
const messageCache = new WeakMap<object, Entry>()

function userBlock(id: string, text: string, meta: MishuMetadata): Block {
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
  readonly live: boolean
}

function contextOf(parts: readonly MishuPart[], live: boolean): Context {
  return {
    parts,
    live,
    replaced: new Set(parts.flatMap((part) => (part.type === 'data-error' && part.data.replaces !== undefined ? [part.data.replaces] : []))),
    terminals: new Map(parts.flatMap((part) => (part.type === 'data-terminal' && part.id !== undefined ? [[part.id, part.data] as const] : []))),
    snapshots: new Map(parts.flatMap((part) => (part.type === 'data-checkpoint' ? [[part.data.userId, part.data.snapshot] as const] : []))),
  }
}

function blocksOfPart(part: MishuPart, context: Context, parent: string | undefined): readonly Block[] {
  switch (part.type) {
    case 'text': {
      const id = mishuOf(part).id ?? ''
      if (context.replaced.has(id)) return NONE
      return memoized(partCache, part, [parent, part.text, part.state], () => [{ type: 'assistant', messageId: id, text: part.text, streaming: part.state === 'streaming', ...parentOf(parent) }])
    }
    case 'reasoning':
      return memoized(partCache, part, [parent, part.text, part.state, context.live], () => [{ type: 'reasoning', messageId: part.id ?? '', text: part.text, streaming: context.live || part.state === 'streaming', ...parentOf(parent) }])
    case 'dynamic-tool': {
      const terminal = context.terminals.get(part.toolCallId)
      return memoized(partCache, part, [parent, terminal, context.live], () => {
        const facts = toolFacts(part)
        const tool: Block = {
          type: 'tool',
          toolCallId: facts.toolCallId,
          title: facts.title,
          toolKind: facts.toolKind,
          status: facts.status,
          rawInput: facts.rawInput,
          content: facts.content,
          output: facts.output,
          terminal: terminal === undefined ? null : { data: terminal.data, exit: terminal.exit },
          durationMs: facts.durationMs,
          startedAt: facts.startedAt,
          ...(facts.subagent === undefined ? {} : { subagent: facts.subagent }),
          ...parentOf(parent),
        }
        return facts.child === undefined ? [tool] : [tool, ...childBlocks(facts.child, facts.toolCallId, context.live)]
      })
    }
    case 'data-plan':
      return memoized(partCache, part, [parent], () => [{ type: 'plan', turn: part.data.turn, entries: part.data.entries, ...parentOf(parent) }])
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
      return memoized(partCache, part, [snapshot], () => [userBlock(part.id, textOf(part.parts), snapshot === undefined ? meta : { ...meta, snapshot })])
    }
    default:
      return NONE
  }
}

function childBlocks(message: MishuMessage, parent: string, live: boolean): readonly Block[] {
  return memoized(messageCache, message, [parent, live], () => {
    const context = contextOf(message.parts, live)
    return message.parts.flatMap((part) => blocksOfPart(part, context, parent))
  })
}

function blocksOfMessage(message: MishuMessage, live: boolean): readonly Block[] {
  return memoized(messageCache, message, [undefined, live], () => {
    if (message.role === 'user') return [userBlock(message.id, textOf(message.parts), message.metadata ?? {})]
    const context = contextOf(message.parts, live)
    return message.parts.flatMap((part) => blocksOfPart(part, context, undefined))
  })
}

export interface ChatBlocks {
  readonly blocks: readonly Block[]
  readonly turnEnds: readonly TurnEnd[]
}

export function blocksOfMessages(messages: readonly MishuMessage[], run: RunState, turnEnds: readonly ChatTurnEnd[]): ChatBlocks {
  const liveAt = run.state === 'running' ? messages.length - 1 : -1
  const perMessage = messages.map((message, index) => blocksOfMessage(message, index === liveAt && message.role === 'assistant'))
  const before = [0]
  for (const blocks of perMessage) before.push((before.at(-1) ?? 0) + blocks.length)
  return {
    blocks: perMessage.flat(),
    turnEnds: turnEnds.map((end) => ({ at: end.at, blocks: before[Math.min(end.messages, perMessage.length)] ?? 0, outcome: end.outcome })),
  }
}

export interface ChatConversation {
  readonly messages: readonly MishuMessage[]
  readonly turnEnds: readonly ChatTurnEnd[]
  readonly lastSeq: number
  readonly run: RunState
  readonly permissions: readonly PendingPermission[]
  readonly title: string | null
  readonly usage: ConversationState['usage']
  readonly commands: ConversationState['commands']
  readonly synced: boolean
  readonly syncs: number
}

export function conversationOfChat(chat: ChatConversation): ConversationState {
  const { blocks, turnEnds } = blocksOfMessages(chat.messages, chat.run, chat.turnEnds)
  return { blocks, turnEnds, lastSeq: chat.lastSeq, run: chat.run, permissions: chat.permissions, title: chat.title, usage: chat.usage, commands: chat.commands, synced: chat.synced, syncs: chat.syncs }
}
