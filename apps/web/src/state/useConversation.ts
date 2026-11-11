import { useEffect, useReducer } from 'react'
import type { Api } from '../api/client.ts'
import { conversationReducer, initialConversation } from '../conversation/reducer.ts'
import type { ConversationState } from '../conversation/reducer.ts'

export function useConversation(api: Api, sessionId: string | null): ConversationState {
  const [state, dispatch] = useReducer(conversationReducer, initialConversation)

  useEffect(() => {
    dispatch({ type: 'reset' })
    if (sessionId === null) return undefined
    const open = () =>
      api.openEvents(sessionId, {
        onEvent: (event) => { dispatch({ type: 'event', event }) },
        onReset: () => { dispatch({ type: 'reset' }) },
        onSynced: () => { dispatch({ type: 'synced' }) },
        onProblem: (message) => { dispatch({ type: 'problem', message }) },
      })
    let close: (() => void) | null = open()
    const closeStreamForBackForwardCache = () => {
      close?.()
      close = null
    }
    const reopenStream = (event: PageTransitionEvent) => {
      if (!event.persisted || close !== null) return
      dispatch({ type: 'reset' })
      close = open()
    }
    window.addEventListener('pagehide', closeStreamForBackForwardCache)
    window.addEventListener('pageshow', reopenStream)
    return () => {
      window.removeEventListener('pagehide', closeStreamForBackForwardCache)
      window.removeEventListener('pageshow', reopenStream)
      close?.()
    }
  }, [api, sessionId])

  return state
}
