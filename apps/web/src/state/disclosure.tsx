import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'

const MAX_SESSIONS = 50
const MAX_ITEMS = 1000

const sessions = new Map<string, Map<string, boolean>>()
const listeners = new Set<() => void>()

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
  for (const listener of listeners) listener()
}

export function clearOpenStates(): void {
  sessions.clear()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const SessionScope = createContext('')

export const DisclosureScope = SessionScope.Provider

export function useSessionScope(): string {
  return useContext(SessionScope)
}

export function useOpenState(key: string, fallback: boolean): readonly [boolean, (open: boolean) => void] {
  const sessionId = useContext(SessionScope)
  const explicit = useSyncExternalStore(subscribe, () => peekOpen(sessionId, key))
  const set = useCallback((open: boolean) => { setOpen(sessionId, key, open) }, [sessionId, key])
  return [explicit ?? fallback, set]
}
