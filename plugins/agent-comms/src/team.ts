import type { DelegationKind, LiveStatus, SessionView, TeamNode } from '@mishu/protocol'

export const MAX_DEPTH = 2

type Relation = Pick<SessionView, 'id' | 'parent'>

export type AllowPolicy = (from: Relation, to: Relation) => boolean

export const callerAndChildren: AllowPolicy = (from, to) => from.parent === to.id || to.parent === from.id

export function depthOf(sessions: ReadonlyMap<string, Relation>, id: string): number {
  let depth = 0
  for (let current = sessions.get(id); current?.parent !== undefined; current = sessions.get(current.parent)) depth += 1
  return depth
}

export function isDeliverable(status: LiveStatus | undefined): boolean {
  return status === 'idle' || status === 'failed' || status === 'closed'
}

export interface Delegated {
  readonly via: DelegationKind
  readonly prompt: string
  readonly endedAt?: string
}

export function buildTeams(sessions: readonly SessionView[], delegations: ReadonlyMap<string, Delegated> = new Map()): TeamNode[] {
  const known = new Set(sessions.map((s) => s.id))
  const byParent = new Map<string, SessionView[]>()
  for (const session of sessions) {
    if (session.parent === undefined || !known.has(session.parent)) continue
    byParent.set(session.parent, [...(byParent.get(session.parent) ?? []), session])
  }
  const node = (session: SessionView, depth: number): TeamNode => ({
    id: session.id,
    agent: session.agent,
    title: session.title,
    status: session.status,
    depth,
    createdAt: session.createdAt,
    ...delegations.get(session.id),
    children: (byParent.get(session.id) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((child) => node(child, depth + 1)),
  })
  return sessions
    .filter((s) => (s.parent === undefined || !known.has(s.parent)) && byParent.has(s.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((root) => node(root, 0))
}
