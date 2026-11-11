import type { SessionSummary } from '../api/types.ts'
import { basename } from '../lib/format.ts'
import { AGENT_NAMES } from './agents.ts'

export type ActiveGroup = 'needs-you' | 'running' | 'unseen'

export function activeGroup(session: SessionSummary): ActiveGroup | null {
  if (session.archivedAt !== null) return null
  if (session.status === 'needs-permission') return 'needs-you'
  if (session.status === 'running') return 'running'
  if ((session.status === 'idle' || session.status === 'failed') && session.unseen) return 'unseen'
  return null
}

const GROUP_ORDER: Record<ActiveGroup, number> = { 'needs-you': 0, running: 1, unseen: 2 }

const longestWaitingFirst = (a: SessionSummary, b: SessionSummary) => a.updatedAt.localeCompare(b.updatedAt)
const stableByCreation = (a: SessionSummary, b: SessionSummary) => a.createdAt.localeCompare(b.createdAt)
const latestFinishedFirst = (a: SessionSummary, b: SessionSummary) => b.updatedAt.localeCompare(a.updatedAt)

const WITHIN_GROUP: Record<ActiveGroup, (a: SessionSummary, b: SessionSummary) => number> = {
  'needs-you': longestWaitingFirst,
  running: stableByCreation,
  unseen: latestFinishedFirst,
}

export function activeSessions(sessions: readonly SessionSummary[]): SessionSummary[] {
  const ranked: { session: SessionSummary; group: ActiveGroup }[] = []
  for (const session of sessions) {
    const group = activeGroup(session)
    if (group !== null) ranked.push({ session, group })
  }
  ranked.sort(
    (a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || WITHIN_GROUP[a.group](a.session, b.session),
  )
  return ranked.map((entry) => entry.session)
}

export function activeSubtitle(session: SessionSummary, all: readonly SessionSummary[]): string {
  const agent = AGENT_NAMES[session.agent]
  const parent = session.parent === undefined ? undefined : all.find((candidate) => candidate.id === session.parent)
  return parent === undefined ? `${agent}, ${basename(session.cwd)}` : `${agent}, from ${parent.title}`
}

export function defaultSession(sessions: readonly SessionSummary[]): SessionSummary | null {
  const roots = sessions.filter((session) => session.parent === undefined && session.archivedAt === null)
  return roots.find((session) => session.status === 'running') ?? roots[0] ?? null
}
