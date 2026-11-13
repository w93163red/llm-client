import { useSyncExternalStore } from 'react'

let ended = false
const listeners = new Set<() => void>()

export function reportSessionEnded(): void {
  if (ended) return
  ended = true
  for (const listener of listeners) listener()
}

export function sessionHasEnded(): boolean {
  return ended
}

export function resetSessionGuard(): void {
  ended = false
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useSessionEnded(): boolean {
  return useSyncExternalStore(subscribe, () => ended, () => false)
}
