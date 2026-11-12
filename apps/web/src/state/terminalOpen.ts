import { useCallback, useState } from 'react'

const KEY = 'mishu.terminal.open'

export function readOpenTerminals(): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [])
  } catch {
    return new Set()
  }
}

function storeOpenTerminals(ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...ids]))
  } catch {
    return
  }
}

export interface OpenTerminals {
  readonly isOpen: (sessionId: string | null) => boolean
  readonly setOpen: (sessionId: string, open: boolean) => void
}

export function useOpenTerminals(): OpenTerminals {
  const [ids, setIds] = useState(readOpenTerminals)
  const setOpen = useCallback((sessionId: string, open: boolean) => {
    setIds((current) => {
      if (current.has(sessionId) === open) return current
      const next = new Set(current)
      if (open) next.add(sessionId)
      else next.delete(sessionId)
      storeOpenTerminals(next)
      return next
    })
  }, [])
  const isOpen = useCallback((sessionId: string | null) => sessionId !== null && ids.has(sessionId), [ids])
  return { isOpen, setOpen }
}
