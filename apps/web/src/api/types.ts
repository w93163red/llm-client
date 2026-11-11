import { AgentRegistryEntry, IsoTime, Session } from '@mishu/protocol'
import type { AgentId, PermissionOptionKind } from '@mishu/protocol'
import { z } from 'zod'

export const LiveStatus = z.enum(['idle', 'running', 'needs-permission', 'failed', 'closed'])
export type LiveStatus = z.infer<typeof LiveStatus>

export const SessionSummary = Session.extend({
  status: LiveStatus,
  unseen: z.boolean(),
  runningSince: IsoTime.optional(),
})
export type SessionSummary = z.infer<typeof SessionSummary>

export const SessionList = z.array(SessionSummary)
export const AgentList = z.array(AgentRegistryEntry)

export const SlotContribution = z.object({
  plugin: z.string().min(1),
  id: z.string().min(1),
  payload: z.unknown(),
})
export type SlotContribution = z.infer<typeof SlotContribution>
export const SlotContributions = z.array(SlotContribution)

export interface CreateSessionRequest {
  readonly agent: AgentId
  readonly cwd: string
  readonly title?: string
}

export interface PermissionAnswer {
  readonly requestId: string
  readonly kind: PermissionOptionKind
}
