import { z } from 'zod'
import { ActionSummary } from './a2ui.ts'
import { AgentId } from './agents.ts'
import { ConfigChoice, ConfigOption } from './config.ts'

export const IsoTime = z.iso.datetime({ offset: true })

export const AbsolutePath = z.string().regex(/^\//, 'must be an absolute path')

export const SessionId = z.string().min(1).brand<'SessionId'>()
export type SessionId = z.infer<typeof SessionId>

export const ImageMime = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
export type ImageMime = z.infer<typeof ImageMime>

export const DocumentMime = z.enum(['application/pdf'])
export type DocumentMime = z.infer<typeof DocumentMime>

export const AttachmentMime = z.enum([...ImageMime.options, ...DocumentMime.options])
export type AttachmentMime = z.infer<typeof AttachmentMime>

export interface AttachmentType {
  readonly kind: 'image' | 'document'
  readonly extension: string
  readonly label: string
  readonly uploadCap: number
}

export const ATTACHMENT_TYPES: Readonly<Record<AttachmentMime, AttachmentType>> = {
  'image/png': { kind: 'image', extension: 'png', label: 'png', uploadCap: 4 * 1024 * 1024 },
  'image/jpeg': { kind: 'image', extension: 'jpg', label: 'jpeg', uploadCap: 4 * 1024 * 1024 },
  'image/gif': { kind: 'image', extension: 'gif', label: 'gif', uploadCap: 4 * 1024 * 1024 },
  'image/webp': { kind: 'image', extension: 'webp', label: 'webp', uploadCap: 4 * 1024 * 1024 },
  'application/pdf': { kind: 'document', extension: 'pdf', label: 'pdf', uploadCap: 25 * 1024 * 1024 },
}

export const IMAGE_LIMITS = { maxEdge: 1568, maxBytes: 3_750_000, uploadCap: 4 * 1024 * 1024, perPrompt: 20 } as const

export const FILE_LIMITS = { uploadCap: Math.max(...Object.values(ATTACHMENT_TYPES).map((type) => type.uploadCap)), perPrompt: 10, mentionsPerPrompt: 20, nameLength: 255 } as const

export const ImageId = z.string().regex(/^[0-9a-f]{64}$/, 'must be a sha256 hex digest')
export type ImageId = z.infer<typeof ImageId>

export const StoredAttachment = z.object({
  id: ImageId,
  mimeType: AttachmentMime,
  bytes: z.number().int().positive(),
})
export type StoredAttachment = z.infer<typeof StoredAttachment>

export const ImageAttachment = z.object({
  id: ImageId,
  mimeType: ImageMime,
  bytes: z.number().int().positive(),
})
export type ImageAttachment = z.infer<typeof ImageAttachment>

export const FileAttachment = z.object({
  id: ImageId,
  mimeType: DocumentMime,
  bytes: z.number().int().positive(),
  name: z.string().min(1).max(FILE_LIMITS.nameLength),
})
export type FileAttachment = z.infer<typeof FileAttachment>

export const UserOrigin = z.enum(['skill-review', 'a2ui'])
export type UserOrigin = z.infer<typeof UserOrigin>

export const UnsentMessage = z.object({
  id: z.string().min(1),
  text: z.string(),
  images: z.array(ImageAttachment),
  files: z.array(FileAttachment).optional(),
  mentions: z.array(z.string().min(1)).optional(),
  at: IsoTime,
  draft: z.literal(true).optional(),
  origin: UserOrigin.optional(),
  actionSummary: ActionSummary.optional(),
})
export type UnsentMessage = z.infer<typeof UnsentMessage>

export const SessionUsage = z.object({
  used: z.number().int().nonnegative(),
  size: z.number().int().nonnegative(),
  cost: z.number().nonnegative().optional(),
  at: IsoTime,
})
export type SessionUsage = z.infer<typeof SessionUsage>

export const DelegationKind = z.enum(['handoff', 'assign'])
export type DelegationKind = z.infer<typeof DelegationKind>

export const Delegation = z.object({
  via: DelegationKind,
  prompt: z.string(),
  endedAt: IsoTime.optional(),
})
export type Delegation = z.infer<typeof Delegation>

export const BranchContext = z.enum(['forked', 'replayed', 'fresh'])
export type BranchContext = z.infer<typeof BranchContext>

export const Branch = z.object({
  from: SessionId,
  beforeUserId: z.string().min(1),
  context: BranchContext,
  replayPending: z.boolean(),
  filesRestored: z.boolean(),
  undoSnapshot: z.string().min(1).optional(),
})
export type Branch = z.infer<typeof Branch>

export const ImportedFrom = z.object({
  at: IsoTime,
  messages: z.number().int().nonnegative(),
})
export type ImportedFrom = z.infer<typeof ImportedFrom>

export const CODEX_CONTEXT_WINDOWS = [128_000, 500_000, 1_000_000] as const
export const CodexContextWindow = z.literal(CODEX_CONTEXT_WINDOWS)

export const Session = z.object({
  id: SessionId,
  agent: AgentId,
  agentSessionId: z.string().min(1).optional(),
  owner: z.string().min(1),
  cwd: AbsolutePath,
  extraDirs: z.array(AbsolutePath),
  appMode: z.string().min(1),
  agentMode: z.string().min(1).optional(),
  codexContextWindow: CodexContextWindow.optional(),
  config: z.record(z.string(), ConfigChoice),
  configOptions: z.array(ConfigOption).optional(),
  title: z.string(),
  titleLocked: z.boolean(),
  started: z.boolean(),
  usage: SessionUsage.optional(),
  unsent: z.array(UnsentMessage),
  queuePaused: z.boolean().optional(),
  gone: z.boolean(),
  finishedAt: IsoTime.optional(),
  unseen: z.boolean(),
  archivedAt: IsoTime.nullable(),
  parent: SessionId.optional(),
  delegation: Delegation.optional(),
  branch: Branch.optional(),
  imported: ImportedFrom.optional(),
  createdAt: IsoTime,
  updatedAt: IsoTime,
})
export type Session = z.infer<typeof Session>
