import { useEffect, useReducer } from 'react'
import type { Api } from '../api/client.ts'
import { conversationReducer, initialConversation } from '../conversation/reducer.ts'
import type { ConversationState } from '../conversation/reducer.ts'

export function useConversation(api: Api, sessionId: string | null): ConversationState {
  const [state, dispatch] = useReducer(conversationReducer, initialConversation)

  useEffect(() => {
    dispatch({ type: 'reset' })
    if (sessionId === null) return undefined
    return api.openEvents(sessionId, {
      onEvent: (event) => { dispatch({ type: 'event', event }) },
      onReset: () => { dispatch({ type: 'reset' }) },
      onSynced: () => { dispatch({ type: 'synced' }) },
      onProblem: (message) => { dispatch({ type: 'problem', message }) },
    })
  }, [api, sessionId])

  return state
}
