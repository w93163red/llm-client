import { useEffect, useState } from 'react'
import type { CommsMessage, TeamNode } from '@mishu/protocol'
import type { Api } from '../api/client.ts'

export interface CommsState {
  readonly teams: readonly TeamNode[]
  readonly messages: readonly CommsMessage[]
}

const NONE: CommsState = { teams: [], messages: [] }

export function useComms(api: Api, sessionId: string | null, refreshKey: string): CommsState {
  const [state, setState] = useState<{ sessionId: string | null; value: CommsState }>({ sessionId: null, value: NONE })
  useEffect(() => {
    if (sessionId === null) return undefined
    let current = true
    Promise.all([api.commsTeams(), api.commsMessages(sessionId)]).then(
      ([teams, messages]) => { if (current) setState({ sessionId, value: { teams, messages } }) },
      () => { if (current) setState({ sessionId, value: NONE }) },
    )
    return () => { current = false }
  }, [api, sessionId, refreshKey])
  return state.sessionId === sessionId ? state.value : NONE
}
