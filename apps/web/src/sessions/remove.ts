import type { SessionView } from '@mishu/protocol'

export function deleteBlocker(session: SessionView): string | null {
  return session.status === 'running' || session.status === 'needs-permission' ? 'Stop the session before deleting it' : null
}
