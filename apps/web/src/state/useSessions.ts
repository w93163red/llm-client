import { useCallback, useEffect, useState } from 'react'
import type { Api } from '../api/client.ts'
import type { SessionSummary } from '../api/types.ts'

export interface SessionsState {
  readonly sessions: readonly SessionSummary[]
  readonly error: string | null
  readonly refresh: () => Promise<void>
}

// The API has no push channel for the session list, so the list is polled.
export function useSessions(api: Api, intervalMs = 2000): SessionsState {
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([])
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSessions(await api.listSessions())
      setError(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load sessions.')
    }
  }, [api])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), intervalMs)
    return () => { clearInterval(timer) }
  }, [refresh, intervalMs])

  return { sessions, error, refresh }
}
