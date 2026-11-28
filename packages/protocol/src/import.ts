import { z } from 'zod'
import { AgentId } from './agents.ts'
import { SessionView } from './api.ts'
import { AbsolutePath, IsoTime, SessionId } from './session.ts'

export const IMPORT_LIST_LIMIT = 500

export const RECENTLY_ACTIVE_MS = 10 * 60 * 1000

export const ImportableSession = z.object({
  agentSessionId: z.string().min(1),
  cwd: AbsolutePath,
  title: z.string().nullable(),
  updatedAt: IsoTime.nullable(),
  messages: z.number().int().nonnegative().optional(),
  imported: SessionId.nullable(),
  recentlyActive: z.boolean(),
})
export type ImportableSession = z.infer<typeof ImportableSession>

export const ImportableResponse = z.object({
  agent: AgentId,
  store: z.string().min(1).optional(),
  sessions: z.array(ImportableSession),
  truncated: z.boolean(),
})
export type ImportableResponse = z.infer<typeof ImportableResponse>

export const ImportSessionRequest = z.object({
  agent: AgentId,
  agentSessionId: z.string().min(1),
  cwd: AbsolutePath,
  title: z.string().trim().min(1).max(200).optional(),
  updatedAt: IsoTime.optional(),
})
export type ImportSessionRequest = z.infer<typeof ImportSessionRequest>

export const ImportSessionResponse = z.object({ session: SessionView, existing: z.boolean() })
export type ImportSessionResponse = z.infer<typeof ImportSessionResponse>
