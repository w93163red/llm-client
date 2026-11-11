import { useCallback, useEffect, useState } from 'react'
import type { Api } from '../api/client.ts'
import type { SessionView } from '@mishu/protocol'

export interface SessionsState {
  readonly sessions: readonly SessionView[]
  readonly loaded: boolean
  readonly error: string | null
  readonly refresh: () => Promise<void>
}

export function useSessions(api: Api, intervalMs = 2000): SessionsState {
  const [sessions, setSessions] = useState<readonly SessionView[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSessions(await api.listSessions())
      setError(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load sessions.')
    }
    setLoaded(true)
  }, [api])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), intervalMs)
    return () => { clearInterval(timer) }
  }, [refresh, intervalMs])

  return { sessions, loaded, error, refresh }
}
