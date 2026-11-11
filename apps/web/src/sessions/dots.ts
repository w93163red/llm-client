import type { SessionSummary } from '../api/types.ts'

export type DotKind = 'ongoing' | 'warn' | 'error' | 'done' | 'idle'

export function dotKind(session: SessionSummary): DotKind {
  switch (session.status) {
    case 'running':
      return 'ongoing'
    case 'needs-permission':
      return 'warn'
    case 'failed':
      return 'error'
    case 'idle':
      return session.unseen ? 'done' : 'idle'
    case 'closed':
      return 'idle'
  }
}

export function childrenByParent(sessions: readonly SessionSummary[]): Map<string, SessionSummary[]> {
  const children = new Map<string, SessionSummary[]>()
  for (const session of sessions) {
    if (session.parent === undefined) continue
    children.set(session.parent, [...(children.get(session.parent) ?? []), session])
  }
  return children
}
