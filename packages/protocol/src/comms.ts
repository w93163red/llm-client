import { z } from 'zod'
import { AgentId } from './agents.ts'
import { LiveStatus, SessionView } from './api.ts'
import { AbsolutePath, DelegationKind, IsoTime, SessionId } from './session.ts'

export const CommsMessageState = z.enum(['queued', 'blocked', 'held', 'delivered', 'failed'])
export type CommsMessageState = z.infer<typeof CommsMessageState>

export const CommsMessage = z.object({
  id: z.string().min(1),
  from: SessionId,
  to: SessionId,
  kind: z.enum(['message', 'result']),
  origin: z.literal('user').optional(),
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
  readonly createdAt: string
  readonly via?: DelegationKind | undefined
  readonly prompt?: string | undefined
  readonly endedAt?: string | undefined
  readonly children: readonly TeamNode[]
}

export const TeamNode: z.ZodType<TeamNode> = z.object({
  id: SessionId,
  agent: AgentId,
  title: z.string(),
  status: LiveStatus,
  depth: z.number().int().nonnegative(),
  createdAt: IsoTime,
  via: DelegationKind.optional(),
  prompt: z.string().optional(),
  endedAt: IsoTime.optional(),
  get children() {
    return z.array(TeamNode)
  },
})

export const CommsTeamsResponse = z.object({ teams: z.array(TeamNode) })
export type CommsTeamsResponse = z.infer<typeof CommsTeamsResponse>

export const AskAgentRequest = z.object({
  agent: AgentId,
  prompt: z.string().trim().min(1),
  cwd: AbsolutePath.optional(),
})
export type AskAgentRequest = z.infer<typeof AskAgentRequest>

export const AskAgentResponse = z.object({ session: SessionView })
export type AskAgentResponse = z.infer<typeof AskAgentResponse>

export const SendCommsMessageRequest = z.object({ to: SessionId, message: z.string().trim().min(1) })
export type SendCommsMessageRequest = z.infer<typeof SendCommsMessageRequest>

export const SendCommsMessageResponse = z.object({ message: CommsMessage })
export type SendCommsMessageResponse = z.infer<typeof SendCommsMessageResponse>
