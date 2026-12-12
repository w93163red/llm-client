import type { SubagentFacts, ToolContent, ToolKind, ToolStatus } from '@mishu/protocol'
import type { ApprovalDescriptor, MishuMessage, MishuPart, ToolMeta, ToolOutput, ToolPart } from './types.ts'

export interface ToolFacts {
  readonly toolCallId: string
  readonly title: string
  readonly toolKind: ToolKind
  readonly status: ToolStatus
  readonly rawInput: unknown
  readonly content: readonly ToolContent[]
  readonly output: string
  readonly durationMs: number | null
  readonly startedAt: string
  readonly subagent: SubagentFacts | undefined
  readonly child: MishuMessage | undefined
  readonly approval: { readonly requestId: string; readonly descriptor: ApprovalDescriptor | undefined; readonly approved: boolean | undefined; readonly reason: string | undefined } | undefined
}

export const isToolPart = (part: MishuPart): part is ToolPart => part.type === 'dynamic-tool'

export function textOf(message: MishuMessage): string {
  return message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
}

/**
 * What the chat reducer kept on a tool block, read back from the tool part.
 * A failed call has no output object in the AI SDK, so its content and child ride in the tool metadata.
 */
export function toolFacts(part: ToolPart): ToolFacts {
  const meta = part.toolMetadata as unknown as ToolMeta | undefined
  const out = part.state === 'output-error' ? undefined : ((part as { output?: unknown }).output as ToolOutput | undefined)
  const approval = 'approval' in part ? part.approval : undefined
  return {
    toolCallId: part.toolCallId,
    title: part.title ?? '',
    toolKind: part.toolName as ToolKind,
    status: out?.status ?? meta?.status ?? 'in_progress',
    rawInput: part.input,
    content: out?.content ?? meta?.failed?.content ?? [],
    output: part.state === 'output-error' ? part.errorText : (out?.output ?? ''),
    durationMs: meta?.durationMs ?? null,
    startedAt: meta?.startedAt ?? '',
    subagent: meta?.subagent,
    child: out?.child ?? meta?.failed?.child,
    approval: approval === undefined
      ? undefined
      : {
          requestId: approval.id,
          descriptor: approval.descriptor as ApprovalDescriptor | undefined,
          approved: 'approved' in approval ? approval.approved : undefined,
          reason: 'reason' in approval ? approval.reason : undefined,
        },
  }
}
