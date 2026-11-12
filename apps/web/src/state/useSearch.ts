import { useEffect, useState } from 'react'
import type { SearchGroup } from '@mishu/protocol'
import type { Api } from '../api/client.ts'

export const SEARCH_DEBOUNCE_MS = 200

export type SearchState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'done'; readonly groups: readonly SearchGroup[]; readonly indexing: boolean }

const IDLE: SearchState = { status: 'idle' }

export function useSearch(api: Api, query: string): SearchState {
  const [result, setResult] = useState<{ readonly query: string; readonly state: SearchState }>({ query: '', state: IDLE })
  const wanted = query.trim()

  useEffect(() => {
    if (wanted === '') return undefined
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api.search(wanted, controller.signal).then(
        (response) => { setResult({ query: wanted, state: { status: 'done', groups: response.groups, indexing: response.indexing } }) },
        (error: unknown) => {
          if (controller.signal.aborted) return
          setResult({ query: wanted, state: { status: 'failed', message: error instanceof Error ? error.message : String(error) } })
        },
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, wanted])

  if (wanted === '') return IDLE
  return result.query === wanted ? result.state : { status: 'loading' }
}
