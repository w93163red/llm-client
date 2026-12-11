import { z } from 'zod'
import { AgentId } from './agents.ts'
import { ActionSummary, UiMessage, UiPlacement } from './a2ui.ts'
import { BranchContext, FileAttachment, ImageAttachment, IsoTime, UserOrigin } from './session.ts'
import { ToolTerminal } from './terminal.ts'

const envelope = {
  seq: z.number().int().nonnegative(),
  ts: IsoTime,
  scope: z.string().min(1).optional(),
  carried: z.literal(true).optional(),
  replayed: z.literal(true).optional(),
}

const parent = z.string().min(1).optional()

const event = <K extends string, B extends z.ZodRawShape>(kind: K, body: B) =>
  z.object({ ...envelope, kind: z.literal(kind), ...body })

export const ToolKind = z.enum(['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'switch_mode', 'other'])
export type ToolKind = z.infer<typeof ToolKind>

export const ToolStatus = z.enum(['pending', 'in_progress', 'completed', 'failed'])
export type ToolStatus = z.infer<typeof ToolStatus>

export const ToolContent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('diff'), path: z.string().min(1), oldText: z.string().nullable(), newText: z.string() }),
])
export type ToolContent = z.infer<typeof ToolContent>

export const SubagentFacts = z.object({
  background: z.boolean().optional(),
  agentType: z.string().min(1).optional(),
  durationMs: z.number().nonnegative().optional(),
  tokens: z.number().int().nonnegative().optional(),
  report: z.string().optional(),
})
export type SubagentFacts = z.infer<typeof SubagentFacts>

export const PermissionOptionKind = z.enum(['allow_once', 'allow_always', 'reject_once', 'reject_always'])
export type PermissionOptionKind = z.infer<typeof PermissionOptionKind>

export const StopReason = z.enum(['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled'])
export type StopReason = z.infer<typeof StopReason>

export const TurnOutcome = z.enum([...StopReason.options, 'failed'])
export type TurnOutcome = z.infer<typeof TurnOutcome>

export const RunStatus = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running') }),
  z.object({ state: z.literal('idle'), stopReason: TurnOutcome }),
])
export type RunStatus = z.infer<typeof RunStatus>

export const RetryHint = z.discriminatedUnion('action', [
  z.object({ action: z.literal('restart') }),
  z.object({ action: z.literal('pick-folder'), missingPaths: z.array(z.string().min(1)).min(1) }),
  z.object({ action: z.literal('pick-model') }),
])
export type RetryHint = z.infer<typeof RetryHint>

export const AgentCommand = z.object({ name: z.string().min(1), description: z.string(), hint: z.string().min(1).optional() })
export type AgentCommand = z.infer<typeof AgentCommand>

export const TranscriptEvent = z.discriminatedUnion('kind', [
  event('user', {
    id: z.string().min(1),
    text: z.string(),
    images: z.array(ImageAttachment),
    files: z.array(FileAttachment).optional(),
    mentions: z.array(z.string().min(1)).optional(),
    origin: UserOrigin.optional(),
    actionSummary: ActionSummary.optional(),
    commsId: z.string().min(1).optional(),
  }),
  event('assistant.delta', { messageId: z.string().min(1), text: z.string(), parentToolCallId: parent }),
  event('assistant', { messageId: z.string().min(1), text: z.string(), parentToolCallId: parent }),
  event('reasoning.delta', { messageId: z.string().min(1), text: z.string(), parentToolCallId: parent }),
  event('tool.start', { toolCallId: z.string().min(1), title: z.string(), toolKind: ToolKind, rawInput: z.unknown().optional(), parentToolCallId: parent }),
  event('tool.update', {
    toolCallId: z.string().min(1),
    status: ToolStatus,
    rawInput: z.unknown().optional(),
    subagent: SubagentFacts.optional(),
    content: z.array(ToolContent),
    output: z.string().optional(),
    terminal: ToolTerminal.optional(),
  }),
  event('tool.end', {
    toolCallId: z.string().min(1),
    ok: z.boolean(),
    output: z.string(),
    fullOutputLength: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
  }),
  event('plan', {
    entries: z.array(
      z.object({
        content: z.string(),
        priority: z.enum(['high', 'medium', 'low']),
        status: z.enum(['pending', 'in_progress', 'completed']),
      }),
    ),
    parentToolCallId: parent,
  }),
  event('permission.request', {
    requestId: z.string().min(1),
    title: z.string(),
    options: z.array(z.object({ optionId: z.string().min(1), name: z.string(), kind: PermissionOptionKind })).min(1),
    toolCallId: z.string().min(1).optional(),
  }),
  event('permission.resolved', {
    requestId: z.string().min(1),
    outcome: z.discriminatedUnion('outcome', [
      z.object({ outcome: z.literal('selected'), kind: PermissionOptionKind }),
      z.object({ outcome: z.literal('cancelled') }),
    ]),
  }),
  event('status', { status: RunStatus }),
  event('title', { text: z.string() }),
  event('usage', {
    used: z.number().int().nonnegative(),
    size: z.number().int().nonnegative(),
    cost: z.number().nonnegative().optional(),
  }),
  event('commands', { commands: z.array(AgentCommand) }),
  event('ui', { surfaceId: z.string().min(1), messages: z.array(UiMessage).min(1), placement: UiPlacement.optional() }),
  event('queued', { id: z.string().min(1), text: z.string(), steering: z.boolean() }),
  event('unsent', { id: z.string().min(1), text: z.string(), steering: z.boolean() }),
  event('checkpoint', { userId: z.string().min(1), snapshot: z.string().min(1).nullable(), why: z.string().min(1).optional() }),
  event('branch', {
    from: z.string().min(1),
    fromTitle: z.string(),
    beforeUserId: z.string().min(1),
    context: BranchContext,
    filesRestored: z.boolean(),
    notice: z.string().min(1).optional(),
  }),
  event('imported', { agent: AgentId, messages: z.number().int().nonnegative(), lastActivity: IsoTime.optional() }),
  event('error', {
    message: z.string(),
    source: z.enum(['prompt', 'agent', 'app']),
    retry: RetryHint.optional(),
    messageId: z.string().min(1).optional(),
    notices: z.array(z.string().min(1)).optional(),
  }),
])
export type TranscriptEvent = z.infer<typeof TranscriptEvent>
export type TranscriptEventKind = TranscriptEvent['kind']
export type TranscriptEventOf<K extends TranscriptEventKind> = Extract<TranscriptEvent, { kind: K }>

type WithoutEnvelope<E> = E extends unknown ? Omit<E, 'seq' | 'ts'> : never
export type EventDraft = WithoutEnvelope<TranscriptEvent>
