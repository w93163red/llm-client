import type { SessionView } from '@mishu/protocol'
import { defaultSession } from './active.ts'

export function deleteBlocker(session: SessionView): string | null {
  return session.status === 'running' || session.status === 'needs-permission' ? 'Stop the session before deleting it' : null
}

export function afterDelete(remaining: readonly SessionView[]): string | null {
  return defaultSession(remaining)?.id ?? null
}
