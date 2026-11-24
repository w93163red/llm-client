import type { SessionView } from '@mishu/protocol'

export type DotKind = 'ongoing' | 'warn' | 'error' | 'done' | 'idle'

export function dotKind(session: SessionView): DotKind {
  if (session.waitingFor !== undefined) return 'warn'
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

export function childrenByParent(sessions: readonly SessionView[]): Map<string, SessionView[]> {
  const children = new Map<string, SessionView[]>()
  for (const session of sessions) {
    if (session.parent === undefined) continue
    children.set(session.parent, [...(children.get(session.parent) ?? []), session])
  }
  return children
}
