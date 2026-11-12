import { useCallback, useState } from 'react'
import type { SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { defaultSession } from '../sessions/active.ts'

export interface DeleteSessionOptions {
  api: Api
  sessions: readonly SessionView[]
  selectedId: string | null
  select: (id: string) => void
  startNew: () => void
  refresh: () => Promise<void>
  onDeleted: (id: string) => void
}

export interface DeleteSession {
  readonly pending: SessionView | null
  readonly request: (session: SessionView) => void
  readonly cancel: () => void
  readonly confirm: (session: SessionView) => Promise<void>
}

export function useDeleteSession({ api, sessions, selectedId, select, startNew, refresh, onDeleted }: DeleteSessionOptions): DeleteSession {
  const [pending, setPending] = useState<SessionView | null>(null)
  const cancel = useCallback(() => { setPending(null) }, [])
  const confirm = useCallback(async (session: SessionView) => {
    await api.deleteSession(session.id)
    onDeleted(session.id)
    if (session.id === selectedId) {
      const next = defaultSession(sessions.filter((other) => other.id !== session.id))?.id ?? null
      if (next === null) startNew()
      else select(next)
    }
    setPending(null)
    await refresh()
  }, [api, onDeleted, refresh, select, selectedId, sessions, startNew])
  return { pending, request: setPending, cancel, confirm }
}
