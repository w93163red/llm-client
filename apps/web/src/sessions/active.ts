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

// Within a group the order must not move while a session streams, so running sessions sort by creation
// time. People waiting longest come first; finished work shows the latest first.
function compareWithinGroup(group: ActiveGroup, a: SessionSummary, b: SessionSummary): number {
  switch (group) {
    case 'needs-you':
      return a.updatedAt.localeCompare(b.updatedAt)
    case 'running':
      return a.createdAt.localeCompare(b.createdAt)
    case 'unseen':
      return b.updatedAt.localeCompare(a.updatedAt)
  }
}

export function activeSessions(sessions: readonly SessionSummary[]): SessionSummary[] {
  const ranked: { session: SessionSummary; group: ActiveGroup }[] = []
  for (const session of sessions) {
    const group = activeGroup(session)
    if (group !== null) ranked.push({ session, group })
  }
  ranked.sort(
    (a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || compareWithinGroup(a.group, a.session, b.session),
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
