import { useEffect, useState } from 'react'
import type { Api } from '../api/client.ts'

export const FILE_DEBOUNCE_MS = 120

interface Suggestions {
  readonly files: readonly string[]
  readonly answeredFor: string | null
}

const NONE: Suggestions = { files: [], answeredFor: null }

export function useFileSuggestions(api: Api | null, cwd: string | null, query: string | null): Suggestions {
  const [suggestions, setSuggestions] = useState<Suggestions>(NONE)
  useEffect(() => {
    if (api === null || cwd === null || query === null) {
      setSuggestions(NONE)
      return undefined
    }
    let current = true
    const timer = setTimeout(() => {
      api.listFiles(cwd, query).then(
        (listing) => { if (current) setSuggestions({ files: listing.files, answeredFor: query }) },
        () => undefined,
      )
    }, FILE_DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [api, cwd, query])
  return suggestions
}
