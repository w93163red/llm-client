import { useCallback, useEffect, useState } from 'react'

const PREFIX = '#/sessions/'

export function parseHash(hash: string): string | null {
  if (!hash.startsWith(PREFIX)) return null
  const id = decodeURIComponent(hash.slice(PREFIX.length))
  return id === '' ? null : id
}

export function useRouteSession(): readonly [string | null, (id: string) => void] {
  const [id, setId] = useState(() => parseHash(window.location.hash))
  useEffect(() => {
    const onChange = () => { setId(parseHash(window.location.hash)) }
    window.addEventListener('hashchange', onChange)
    return () => { window.removeEventListener('hashchange', onChange) }
  }, [])
  const select = useCallback((next: string) => {
    window.location.hash = `${PREFIX}${encodeURIComponent(next)}`
  }, [])
  return [id, select]
}
