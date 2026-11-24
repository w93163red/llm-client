import type { SessionView } from '@mishu/protocol'
import { basename } from '../lib/format.ts'
import { AGENT_NAMES } from './agents.ts'

export type ActiveGroup = 'needs-you' | 'running' | 'unseen'

export function activeGroup(session: SessionView): ActiveGroup | null {
  if (session.archivedAt !== null) return null
  if (session.status === 'needs-permission' || session.waitingFor !== undefined) return 'needs-you'
  if (session.status === 'running') return 'running'
  if ((session.status === 'idle' || session.status === 'failed') && session.unseen) return 'unseen'
  return null
}

const GROUP_ORDER: Record<ActiveGroup, number> = { 'needs-you': 0, running: 1, unseen: 2 }

const longestWaitingFirst = (a: SessionView, b: SessionView) => a.updatedAt.localeCompare(b.updatedAt)
const stableByCreation = (a: SessionView, b: SessionView) => a.createdAt.localeCompare(b.createdAt)
const latestFinishedFirst = (a: SessionView, b: SessionView) => b.updatedAt.localeCompare(a.updatedAt)

const WITHIN_GROUP: Record<ActiveGroup, (a: SessionView, b: SessionView) => number> = {
  'needs-you': longestWaitingFirst,
  running: stableByCreation,
  unseen: latestFinishedFirst,
}

export function activeSessions(sessions: readonly SessionView[]): SessionView[] {
  const ranked: { session: SessionView; group: ActiveGroup }[] = []
  for (const session of sessions) {
    const group = activeGroup(session)
    if (group !== null) ranked.push({ session, group })
  }
  ranked.sort(
    (a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || WITHIN_GROUP[a.group](a.session, b.session),
  )
  return ranked.map((entry) => entry.session)
}

export interface ActiveEntry {
  readonly root: SessionView
  readonly lead: SessionView
  readonly group: ActiveGroup
  readonly shown: readonly SessionView[]
  readonly folded: readonly SessionView[]
  readonly descendants: number
}

function rootOf(session: SessionView, byId: ReadonlyMap<string, SessionView>): SessionView {
  const seen = new Set<string>([session.id])
  let current = session
  for (;;) {
    const parent = current.parent === undefined ? undefined : byId.get(current.parent)
    if (parent === undefined || seen.has(parent.id)) return current
    seen.add(parent.id)
    current = parent
  }
}

export function activeEntries(sessions: readonly SessionView[]): ActiveEntry[] {
  const byId = new Map<string, SessionView>(sessions.map((session) => [session.id, session]))
  const descendants = new Map<string, number>()
  const rootIds = new Map<string, string>()
  for (const session of sessions) {
    const root = rootOf(session, byId)
    rootIds.set(session.id, root.id)
    if (root.id !== session.id) descendants.set(root.id, (descendants.get(root.id) ?? 0) + 1)
  }
  const byRoot = new Map<string, SessionView[]>()
  for (const session of activeSessions(sessions)) {
    const rootId = rootIds.get(session.id) ?? session.id
    byRoot.set(rootId, [...(byRoot.get(rootId) ?? []), session])
  }
  return [...byRoot.entries()].map(([rootId, members]) => {
    const root = byId.get(rootId) ?? members[0]
    const lead = members[0]
    if (root === undefined || lead === undefined) throw new Error(`active entry ${rootId} has no session`)
    const kids = members.filter((member) => member.id !== rootId)
    return {
      root,
      lead,
      group: activeGroup(lead) ?? 'unseen',
      shown: kids.filter((kid) => activeGroup(kid) !== 'unseen'),
      folded: kids.filter((kid) => activeGroup(kid) === 'unseen'),
      descendants: descendants.get(rootId) ?? 0,
    }
  })
}

export function activeSubtitle(session: SessionView, all: readonly SessionView[], descendants = 0): string {
  const agent = AGENT_NAMES[session.agent]
  const parent = session.parent === undefined ? undefined : all.find((candidate) => candidate.id === session.parent)
  if (parent !== undefined) return `${agent}, from ${parent.title}`
  const folder = basename(session.cwd)
  return descendants === 0 ? `${agent}, ${folder}` : `${agent}, ${String(descendants)} ${descendants === 1 ? 'session' : 'sessions'}, ${folder}`
}

export function defaultSession(sessions: readonly SessionView[]): SessionView | null {
  const roots = sessions.filter((session) => session.parent === undefined && session.archivedAt === null)
  return roots.find((session) => session.status === 'running') ?? roots[0] ?? null
}
