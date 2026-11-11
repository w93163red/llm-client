import { useCallback, useEffect, useState } from 'react'

const PREFIX = '#/sessions/'
const NEW_HASH = '#/new'

export type Route = { readonly kind: 'none' } | { readonly kind: 'new' } | { readonly kind: 'session'; readonly id: string }

export function parseHash(hash: string): Route {
  if (hash === NEW_HASH) return { kind: 'new' }
  if (!hash.startsWith(PREFIX)) return { kind: 'none' }
  const id = decodeURIComponent(hash.slice(PREFIX.length))
  return id === '' ? { kind: 'none' } : { kind: 'session', id }
}

export interface Navigation {
  readonly route: Route
  readonly select: (id: string) => void
  readonly startNew: () => void
}

export function useRoute(): Navigation {
  const [route, setRoute] = useState(() => parseHash(window.location.hash))
  useEffect(() => {
    const onChange = () => { setRoute(parseHash(window.location.hash)) }
    window.addEventListener('hashchange', onChange)
    return () => { window.removeEventListener('hashchange', onChange) }
  }, [])
  const select = useCallback((id: string) => {
    window.location.hash = `${PREFIX}${encodeURIComponent(id)}`
  }, [])
  const startNew = useCallback(() => {
    window.location.hash = NEW_HASH
  }, [])
  return { route, select, startNew }
}
