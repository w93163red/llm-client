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
    // A page in the back/forward cache keeps its open connections unless they are closed here.
    const onPageHide = () => {
      close?.()
      close = null
    }
    // The new stream replays the transcript from the start, so the old state has to go first.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || close !== null) return
      dispatch({ type: 'reset' })
      close = open()
    }
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      close?.()
    }
  }, [api, sessionId])

  return state
}
