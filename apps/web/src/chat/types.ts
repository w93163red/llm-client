import type { ChatStatus, DynamicToolUIPart, InferUIMessageChunk, UIMessage } from 'ai'
import type { ActionSummary, AgentCommand, AgentId, BranchContext, FileAttachment, ImageAttachment, PermissionOptionKind, SubagentFacts, TerminalExit, ToolContent, ToolKind, ToolStatus, TurnOutcome, UiMessage, UiPlacement, UserOrigin } from '@mishu/protocol'

export interface MishuMetadata {
  readonly at?: string
  readonly origin?: UserOrigin
  readonly actionSummary?: ActionSummary
  readonly mentions?: readonly string[]
  readonly images?: readonly ImageAttachment[]
  readonly files?: readonly FileAttachment[]
  readonly snapshot?: boolean
  readonly replayed?: true
  readonly outcome?: TurnOutcome
  readonly endedAt?: string
}

export interface PlanData {
  readonly turn: number
  readonly entries: readonly { readonly content: string; readonly status: 'pending' | 'in_progress' | 'completed' }[]
}

export interface PermissionOption {
  readonly optionId: string
  readonly name: string
  readonly kind: PermissionOptionKind
}

export interface ApprovalDescriptor {
  readonly title: string
  readonly options: readonly PermissionOption[]
}

export interface PermissionData extends ApprovalDescriptor {
  readonly requestId: string
  readonly outcome: PermissionOptionKind | 'cancelled' | null
}

export interface UiData {
  readonly surfaceId: string
  readonly since: number
  readonly messages: readonly UiMessage[]
  readonly placement: UiPlacement
  readonly deleted: boolean
}

export interface ErrorData {
  readonly message: string
  readonly replaces?: string
  readonly endedTurn?: true
  readonly notices?: readonly string[]
  readonly pickModel?: true
}

export interface CheckpointData {
  readonly userId: string
  readonly snapshot: boolean
  readonly why?: string
}

export interface BranchData {
  readonly from: string
  readonly fromTitle: string
  readonly beforeUserId: string
  readonly context: BranchContext
  readonly filesRestored: boolean
  readonly notice?: string
}

export interface ImportedData {
  readonly agent: AgentId
  readonly messages: number
  readonly lastActivity?: string
}

export interface TerminalData {
  readonly data: string
  readonly exit: TerminalExit | null
}

export type MishuDataParts = {
  plan: PlanData
  permission: PermissionData
  ui: UiData
  error: ErrorData
  checkpoint: CheckpointData
  branch: BranchData
  imported: ImportedData
  terminal: TerminalData
  title: { readonly text: string }
  usage: { readonly used: number; readonly size: number }
  commands: { readonly commands: readonly AgentCommand[] }
  barrier: { readonly id: string }
}

export type MishuMessage = UIMessage<MishuMetadata, MishuDataParts>
export type MishuChunk = InferUIMessageChunk<MishuMessage>
export type MishuPart = MishuMessage['parts'][number]
export type MishuStatus = ChatStatus

export interface ToolOutput {
  readonly status: ToolStatus
  readonly content: readonly ToolContent[]
  readonly output: string
  readonly child?: MishuMessage
}

export interface ToolMeta {
  readonly startedAt: string
  readonly status: ToolStatus
  readonly durationMs?: number
  readonly subagent?: SubagentFacts
  readonly failed?: { readonly content: readonly ToolContent[]; readonly child?: MishuMessage }
}

export type ToolPart = DynamicToolUIPart

export interface PendingPermission {
  readonly requestId: string
  readonly title: string
  readonly options: readonly PermissionOption[]
  readonly toolCallId: string | null
}

export type RunState =
  | { readonly state: 'idle'; readonly stopReason: TurnOutcome | null }
  | { readonly state: 'running'; readonly since: string }

export interface TurnEnd {
  readonly at: string
  readonly messages: number
  readonly outcome: TurnOutcome
  /** Tool calls that got new steps from a subagent after this turn ended. */
  readonly late: readonly string[]
}

export interface SessionMeta {
  readonly run: RunState
  readonly permissions: readonly PendingPermission[]
  readonly title: string | null
  readonly usage: { readonly used: number; readonly size: number } | null
  readonly commands: readonly AgentCommand[]
  readonly turnEnds: readonly TurnEnd[]
  readonly lastSeq: number
  readonly synced: boolean
  readonly syncs: number
}

export type ToolKindName = ToolKind
