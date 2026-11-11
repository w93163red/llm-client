import { z } from 'zod'
import { AgentId } from './agents.ts'

export const IsoTime = z.iso.datetime({ offset: true })

export const AbsolutePath = z.string().regex(/^\//, 'must be an absolute path')

export const SessionId = z.string().min(1).brand<'SessionId'>()
export type SessionId = z.infer<typeof SessionId>

export const ImageAttachment = z.object({
  mimeType: z.string().regex(/^image\//),
  data: z.base64(),
})
export type ImageAttachment = z.infer<typeof ImageAttachment>

export const UnsentMessage = z.object({
  id: z.string().min(1),
  text: z.string(),
  images: z.array(ImageAttachment),
  at: IsoTime,
})
export type UnsentMessage = z.infer<typeof UnsentMessage>

export const SessionUsage = z.object({
  used: z.number().int().nonnegative(),
  size: z.number().int().nonnegative(),
  cost: z.number().nonnegative().optional(),
  at: IsoTime,
})
export type SessionUsage = z.infer<typeof SessionUsage>

export const Session = z.object({
  id: SessionId,
  agent: AgentId,
  agentSessionId: z.string().min(1).optional(),
  owner: z.string().min(1),
  cwd: AbsolutePath,
  extraDirs: z.array(AbsolutePath),
  appMode: z.string().min(1),
  agentMode: z.string().min(1).optional(),
  config: z.record(z.string(), z.string()),
  title: z.string(),
  titleLocked: z.boolean(),
  firstMessageSent: z.boolean(),
  usage: SessionUsage.optional(),
  unsent: z.array(UnsentMessage),
  gone: z.boolean(),
  // The last time a turn ended or failed, and the last time a client opened the session.
  // A session is unseen while finishedAt is later than seenAt.
  finishedAt: IsoTime.optional(),
  seenAt: IsoTime.optional(),
  archivedAt: IsoTime.nullable(),
  parent: SessionId.optional(),
  createdAt: IsoTime,
  updatedAt: IsoTime,
})
export type Session = z.infer<typeof Session>
