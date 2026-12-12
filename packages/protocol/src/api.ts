import { z } from 'zod'
import { AgentId, AgentRegistryEntry } from './agents.ts'
import { ConfigChoice, ConfigOption, SelectOption } from './config.ts'
import { AbsolutePath, BranchContext, CodexContextWindow, FILE_LIMITS, IMAGE_LIMITS, ImageId, IsoTime, Session, UnsentMessage } from './session.ts'
import { AgentCommand, PermissionOptionKind, TranscriptEvent } from './transcript.ts'

export const ProjectDirectory = z.object({
  entries: z.array(z.object({ name: z.string().min(1), kind: z.enum(['directory', 'file']) })),
  truncated: z.boolean(),
})
export type ProjectDirectory = z.infer<typeof ProjectDirectory>

export const LiveStatus = z.enum(['idle', 'running', 'needs-permission', 'failed', 'closed'])
export type LiveStatus = z.infer<typeof LiveStatus>

export const AgentInstall = z.discriminatedUnion('state', [
  z.object({ state: z.literal('missing') }),
  z.object({ state: z.literal('installing'), progress: z.string() }),
  z.object({ state: z.literal('failed'), error: z.string() }),
  z.object({ state: z.literal('ready') }),
])
export type AgentInstall = z.infer<typeof AgentInstall>

export const AgentInfo = AgentRegistryEntry.extend({ installed: z.boolean(), install: AgentInstall.optional() })
export type AgentInfo = z.infer<typeof AgentInfo>

export const AgentsResponse = z.object({ agents: z.array(AgentInfo) })
export type AgentsResponse = z.infer<typeof AgentsResponse>

export const PluginPageHash = z.string().regex(/^#\/page\/[^/]+\/.+$/)
export type PluginPageHash = z.infer<typeof PluginPageHash>

export const SessionView = Session.extend({ status: LiveStatus, runningSince: IsoTime.optional(), waitingFor: z.string().min(1).optional(), waitingAt: PluginPageHash.optional(), steerable: z.boolean().optional() })
export type SessionView = z.infer<typeof SessionView>

export const SessionsResponse = z.object({ sessions: z.array(SessionView) })
export type SessionsResponse = z.infer<typeof SessionsResponse>

export const CreateSessionRequest = z.object({
  agent: AgentId,
  cwd: AbsolutePath,
  title: z.string().min(1).optional(),
  agentMode: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  codexContextWindow: CodexContextWindow.optional(),
}).refine((request) => request.codexContextWindow === undefined || request.agent === 'codex', 'context window overrides require Codex')
export type CreateSessionRequest = z.infer<typeof CreateSessionRequest>

export const PromptFile = z.object({ id: ImageId, name: z.string().trim().min(1).max(FILE_LIMITS.nameLength) })
export type PromptFile = z.infer<typeof PromptFile>

export const FolderRelativePath = z.string().min(1).max(4096)

export const PromptDelivery = z.enum(['now', 'queue'])
export type PromptDelivery = z.infer<typeof PromptDelivery>

export const PromptRequest = z
  .object({
    text: z.string(),
    deliver: PromptDelivery.default('now'),
    images: z.array(ImageId).max(IMAGE_LIMITS.perPrompt).default([]),
    files: z.array(PromptFile).max(FILE_LIMITS.perPrompt).default([]),
    mentions: z.array(FolderRelativePath).max(FILE_LIMITS.mentionsPerPrompt).default([]),
    clientMessageId: z.string().min(1).max(128).optional(),
  })
  .refine((prompt) => prompt.text.trim() !== '' || prompt.images.length > 0 || prompt.files.length > 0, 'a prompt needs text, an image or a file')
export type PromptRequest = z.infer<typeof PromptRequest>

export const PromptResponse = z.object({ ok: z.literal(true), queued: UnsentMessage.optional(), steered: z.literal(true).optional() })
export type PromptResponse = z.infer<typeof PromptResponse>

export const EditQueuedRequest = z.object({ text: z.string() })
export type EditQueuedRequest = z.infer<typeof EditQueuedRequest>

export const BranchAction = z.enum(['edit', 'rewind', 'retry'])
export type BranchAction = z.infer<typeof BranchAction>

export const BranchRequest = z
  .object({
    userId: z.string().min(1),
    action: BranchAction,
    text: z.string().optional(),
    files: z.enum(['keep', 'restore']).default('keep'),
  })
  .refine((request) => request.action !== 'edit' || (request.text ?? '').trim() !== '', 'an edit needs the new text')
export type BranchRequest = z.infer<typeof BranchRequest>

export const BranchResponse = z.object({ session: SessionView, draft: z.string().optional(), sent: z.boolean() })
export type BranchResponse = z.infer<typeof BranchResponse>

export const FileChanges = z.object({ added: z.array(z.string()), modified: z.array(z.string()), deleted: z.array(z.string()), more: z.number().int().nonnegative() })
export type FileChanges = z.infer<typeof FileChanges>

export const FilePreview = z.discriminatedUnion('state', [
  z.object({ state: z.literal('restorable'), changes: FileChanges }),
  z.object({ state: z.literal('unchanged') }),
  z.object({ state: z.literal('unavailable'), why: z.string().min(1) }),
])
export type FilePreview = z.infer<typeof FilePreview>

export const BranchPreviewResponse = z.object({ context: BranchContext, files: FilePreview })
export type BranchPreviewResponse = z.infer<typeof BranchPreviewResponse>

export const FILE_LIST_LIMIT = { default: 50, max: 200 } as const

export const FileListResponse = z.object({ files: z.array(z.string().min(1)), truncated: z.boolean() })
export type FileListResponse = z.infer<typeof FileListResponse>

export const AgentCommandsResponse = z.object({ commands: z.array(AgentCommand) })
export type AgentCommandsResponse = z.infer<typeof AgentCommandsResponse>

export const AgentSkillsResponse = z.object({ skills: z.array(AgentCommand.pick({ name: true, description: true })) })
export type AgentSkillsResponse = z.infer<typeof AgentSkillsResponse>

export const SubagentEventsResponse = z.object({ events: z.array(TranscriptEvent) })
export type SubagentEventsResponse = z.infer<typeof SubagentEventsResponse>

export const AgentModelResponse = z.object({ option: SelectOption.nullable() })
export type AgentModelResponse = z.infer<typeof AgentModelResponse>

export const RenameSessionRequest = z.object({ title: z.string().trim().min(1).max(200) })
export type RenameSessionRequest = z.infer<typeof RenameSessionRequest>

export const PermissionAnswerRequest = z.object({ requestId: z.string().min(1), kind: PermissionOptionKind })
export type PermissionAnswerRequest = z.infer<typeof PermissionAnswerRequest>

export const SetConfigRequest = z.object({ configId: z.string().min(1), value: ConfigChoice.refine((value) => value !== '', 'value must not be empty') })
export type SetConfigRequest = z.infer<typeof SetConfigRequest>

export const SetConfigResponse = z.object({ ok: z.literal(true), options: z.array(ConfigOption) })
export type SetConfigResponse = z.infer<typeof SetConfigResponse>

export const OkResponse = z.object({ ok: z.literal(true) })
export type OkResponse = z.infer<typeof OkResponse>

export const FolderListing = z.object({
  path: AbsolutePath,
  parent: AbsolutePath.nullable(),
  home: AbsolutePath,
  folders: z.array(z.string().min(1)),
  truncated: z.boolean(),
})
export type FolderListing = z.infer<typeof FolderListing>

export const FolderPickResponse = z.object({ path: AbsolutePath.nullable() })
export type FolderPickResponse = z.infer<typeof FolderPickResponse>

export const SlotEntryView = z.object({
  plugin: z.string(),
  id: z.string(),
  order: z.number(),
  payload: z.record(z.string(), z.unknown()),
})
export type SlotEntryView = z.infer<typeof SlotEntryView>

export const SlotResponse = z.object({ slot: z.string(), entries: z.array(SlotEntryView) })
export type SlotResponse = z.infer<typeof SlotResponse>

export const AuthStatus = z.object({ required: z.boolean(), authenticated: z.boolean() })
export type AuthStatus = z.infer<typeof AuthStatus>

export const ApiErrorCode = z.enum(['bad-request', 'unauthorized', 'not-found', 'conflict', 'agent-unavailable', 'forbidden', 'hung-attempt', 'internal'])
export type ApiErrorCode = z.infer<typeof ApiErrorCode>

export const ApiError = z.object({ error: z.object({ code: ApiErrorCode, message: z.string(), dependents: z.array(z.string()).optional() }) })
export type ApiError = z.infer<typeof ApiError>

export const ResetFrame = z.object({ reason: z.enum(['stale-epoch', 'malformed', 'out-of-range']) })
export type ResetFrame = z.infer<typeof ResetFrame>

export const SyncedFrame = z.object({ cursor: z.string() })
export type SyncedFrame = z.infer<typeof SyncedFrame>
