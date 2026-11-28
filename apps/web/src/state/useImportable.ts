import { useEffect, useState } from 'react'
import type { AgentId, ImportableResponse } from '@mishu/protocol'
import type { Api } from '../api/client.ts'

export type ImportableState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly list: ImportableResponse }
  | { readonly status: 'failed'; readonly message: string }

interface Settled {
  readonly key: string
  readonly outcome: Exclude<ImportableState, { status: 'loading' }>
}

export function useImportable(api: Api, agent: AgentId | null, cwd: string | undefined): { readonly state: ImportableState; readonly retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled | null>(null)
  const key = `${agent ?? ''}|${cwd ?? ''}|${String(attempt)}`

  useEffect(() => {
    if (agent === null) return undefined
    let current = true
    api.listImportable(agent, cwd).then(
      (list) => { if (current) setSettled({ key, outcome: { status: 'ready', list } }) },
      (error: unknown) => { if (current) setSettled({ key, outcome: { status: 'failed', message: error instanceof Error && error.message !== '' ? error.message : 'The sessions could not be listed.' } }) },
    )
    return () => { current = false }
  }, [api, agent, cwd, key])

  return { state: settled?.key === key ? settled.outcome : { status: 'loading' }, retry: () => { setAttempt((count) => count + 1) } }
}
