import { z } from 'zod'
import { AgentId } from './agents.ts'
import { LiveStatus } from './api.ts'
import { IsoTime, SessionId } from './session.ts'

export const CommsMessageState = z.enum(['queued', 'blocked', 'delivered', 'failed'])
export type CommsMessageState = z.infer<typeof CommsMessageState>

export const CommsMessage = z.object({
  id: z.string().min(1),
  from: SessionId,
  to: SessionId,
  kind: z.enum(['message', 'result']),
  text: z.string(),
  state: CommsMessageState,
  createdAt: IsoTime,
  deliveredAt: IsoTime.optional(),
  reason: z.string().optional(),
})
export type CommsMessage = z.infer<typeof CommsMessage>

export const CommsMessagesResponse = z.object({ messages: z.array(CommsMessage) })
export type CommsMessagesResponse = z.infer<typeof CommsMessagesResponse>

export interface TeamNode {
  readonly id: SessionId
  readonly agent: AgentId
  readonly title: string
  readonly status: LiveStatus
  readonly depth: number
  readonly children: readonly TeamNode[]
}

export const TeamNode: z.ZodType<TeamNode> = z.object({
  id: SessionId,
  agent: AgentId,
  title: z.string(),
  status: LiveStatus,
  depth: z.number().int().nonnegative(),
  get children() {
    return z.array(TeamNode)
  },
})

export const CommsTeamsResponse = z.object({ teams: z.array(TeamNode) })
export type CommsTeamsResponse = z.infer<typeof CommsTeamsResponse>
