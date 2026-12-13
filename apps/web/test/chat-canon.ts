import type { ActionSummary, FileAttachment, ImageAttachment, SubagentFacts, ToolContent, ToolKind, ToolStatus, UserOrigin } from '@mishu/protocol'
import { toolFacts } from '../src/chat/parts.ts'
import type { MishuMessage, MishuPart } from '../src/chat/types.ts'

export type Canon =
  | { kind: 'user'; id: string; text: string; at: string; origin?: UserOrigin; actionSummary?: ActionSummary; images?: readonly ImageAttachment[]; files?: readonly FileAttachment[]; mentions?: readonly string[]; snapshot?: boolean; replayed?: true }
  | { kind: 'assistant'; messageId: string; text: string }
  | { kind: 'reasoning'; messageId: string; text: string }
  | { kind: 'tool'; toolCallId: string; title: string; toolKind: ToolKind; status: ToolStatus; rawInput: unknown; content: readonly ToolContent[]; output: string; terminal: { data: string; exit: unknown } | null; durationMs: number | null; startedAt: string; subagent: SubagentFacts | undefined; children: Canon[] }
  | { kind: 'plan'; turn: number; entries: readonly { content: string; status: string }[] }
  | { kind: 'error'; message: string; endedTurn?: true; notices?: readonly string[]; pickModel?: true }
  | { kind: 'branch'; from: string; fromTitle: string; beforeUserId: string; context: string; filesRestored: boolean; notice?: string }
  | { kind: 'imported'; agent: string; messages: number; lastActivity?: string }
  | { kind: 'ui'; surfaceId: string; since: number; messages: readonly unknown[]; placement: string; deleted: boolean }

const mishu = (part: { providerMetadata?: unknown }): Record<string, unknown> => ((part.providerMetadata as { mishu?: Record<string, unknown> } | undefined)?.mishu ?? {})

function canonParts(parts: readonly MishuPart[]): Canon[] {
  const replaced = new Set(parts.flatMap((part) => (part.type === 'data-error' && part.data.replaces !== undefined ? [part.data.replaces] : [])))
  const terminals = new Map(parts.flatMap((part) => (part.type === 'data-terminal' && part.id !== undefined ? [[part.id, part.data] as const] : [])))
  const snapshots = new Map(parts.flatMap((part) => (part.type === 'data-checkpoint' ? [[part.data.userId, part.data.snapshot] as const] : [])))
  const out: Canon[] = []
  for (const part of parts) {
    switch (part.type) {
      case 'text': {
        const id = mishu(part)['id'] as string
        if (!replaced.has(id)) out.push({ kind: 'assistant', messageId: id, text: part.text })
        break
      }
      case 'reasoning':
        out.push({ kind: 'reasoning', messageId: part.id ?? '', text: part.text })
        break
      case 'dynamic-tool': {
        const facts = toolFacts(part)
        const terminal = terminals.get(part.toolCallId)
        out.push({ kind: 'tool', toolCallId: facts.toolCallId, title: facts.title, toolKind: facts.toolKind, status: facts.status, rawInput: facts.rawInput, content: facts.content, output: facts.output, terminal: terminal === undefined ? null : terminal, durationMs: facts.durationMs, startedAt: facts.startedAt, subagent: facts.subagent, children: facts.child === undefined ? [] : canonParts(facts.child.parts) })
        break
      }
      case 'data-plan':
        out.push({ kind: 'plan', turn: part.data.turn, entries: part.data.entries })
        break
      case 'data-error':
        out.push({ kind: 'error', message: part.data.message, ...(part.data.endedTurn === undefined ? {} : { endedTurn: part.data.endedTurn }), ...(part.data.notices === undefined ? {} : { notices: part.data.notices }), ...(part.data.pickModel === undefined ? {} : { pickModel: part.data.pickModel }) })
        break
      case 'data-branch':
        out.push({ kind: 'branch', from: part.data.from, fromTitle: part.data.fromTitle, beforeUserId: part.data.beforeUserId, context: part.data.context, filesRestored: part.data.filesRestored, ...(part.data.notice === undefined ? {} : { notice: part.data.notice }) })
        break
      case 'data-imported':
        out.push({ kind: 'imported', agent: part.data.agent, messages: part.data.messages, ...(part.data.lastActivity === undefined ? {} : { lastActivity: part.data.lastActivity }) })
        break
      case 'data-ui':
        out.push({ kind: 'ui', surfaceId: part.data.surfaceId, since: part.data.since, messages: part.data.messages, placement: part.data.placement, deleted: part.data.deleted })
        break
      case 'steering-message': {
        const meta = mishu(part.parts[0] ?? {}) as { at?: string; origin?: UserOrigin; actionSummary?: ActionSummary; images?: ImageAttachment[]; files?: FileAttachment[]; mentions?: string[]; replayed?: true }
        out.push({ kind: 'user', id: part.id, text: part.parts.flatMap((inner) => (inner.type === 'text' ? [inner.text] : [])).join(''), at: meta.at ?? '', ...(meta.origin === undefined ? {} : { origin: meta.origin }), ...(meta.actionSummary === undefined ? {} : { actionSummary: meta.actionSummary }), ...(meta.images === undefined ? {} : { images: meta.images }), ...(meta.files === undefined ? {} : { files: meta.files }), ...(meta.mentions === undefined ? {} : { mentions: meta.mentions }), ...(snapshots.has(part.id) ? { snapshot: snapshots.get(part.id) as boolean } : {}), ...(meta.replayed === undefined ? {} : { replayed: meta.replayed }) })
        break
      }
      default:
        break
    }
  }
  return out
}

export function canonOfMessages(messages: readonly MishuMessage[]): Canon[] {
  return messages.flatMap((message): Canon[] => {
    if (message.role === 'user') {
      const meta = message.metadata ?? {}
      return [{ kind: 'user', id: message.id, text: message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''), at: meta.at ?? '', ...(meta.origin === undefined ? {} : { origin: meta.origin }), ...(meta.actionSummary === undefined ? {} : { actionSummary: meta.actionSummary }), ...(meta.images === undefined ? {} : { images: meta.images }), ...(meta.files === undefined ? {} : { files: meta.files }), ...(meta.mentions === undefined ? {} : { mentions: meta.mentions }), ...(meta.snapshot === undefined ? {} : { snapshot: meta.snapshot }), ...(meta.replayed === undefined ? {} : { replayed: meta.replayed }) }]
    }
    return canonParts(message.parts)
  })
}
