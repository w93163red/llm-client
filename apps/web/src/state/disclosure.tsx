import { createContext, useCallback, useContext, useState, useSyncExternalStore } from 'react'

const MAX_SESSIONS = 50
const MAX_ITEMS = 1000

const sessions = new Map<string, Map<string, boolean>>()
const listeners = new Set<() => void>()
let version = 0

export function peekOpen(sessionId: string, key: string): boolean | undefined {
  return sessions.get(sessionId)?.get(key)
}

export function setOpen(sessionId: string, key: string, open: boolean): void {
  const items = sessions.get(sessionId) ?? new Map<string, boolean>()
  sessions.delete(sessionId)
  sessions.set(sessionId, items)
  items.delete(key)
  items.set(key, open)
  for (const stale of items.keys()) {
    if (items.size <= MAX_ITEMS) break
    items.delete(stale)
  }
  for (const stale of sessions.keys()) {
    if (sessions.size <= MAX_SESSIONS) break
    sessions.delete(stale)
  }
  version++
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const SessionScope = createContext<string | null>(null)

export const DisclosureScope = SessionScope.Provider

export function useStoreVersion(): number {
  return useSyncExternalStore(subscribe, () => version)
}

export function useOpenState(key: string, fallback: boolean): readonly [boolean, (open: boolean) => void] {
  const sessionId = useContext(SessionScope)
  const explicit = useSyncExternalStore(subscribe, () => (sessionId === null ? undefined : peekOpen(sessionId, key)))
  const [local, setLocal] = useState<boolean | undefined>(undefined)
  const set = useCallback((open: boolean) => {
    if (sessionId === null) setLocal(open)
    else setOpen(sessionId, key, open)
  }, [sessionId, key])
  return [(sessionId === null ? local : explicit) ?? fallback, set]
}
