import { useEffect, useReducer, useState } from 'react'
import type { Api } from '../api/client.ts'
import { releaseWhileHidden } from '../api/tab-visibility.ts'
import { conversationReducer, initialConversation } from '../conversation/reducer.ts'
import type { ConversationState } from '../conversation/reducer.ts'

export function useConversation(api: Api, sessionId: string | null): ConversationState {
  const [state, dispatch] = useReducer(conversationReducer, initialConversation)
  const [owner, setOwner] = useState(sessionId)
  if (owner !== sessionId) {
    setOwner(sessionId)
    dispatch({ type: 'reset' })
  }

  useEffect(() => {
    dispatch({ type: 'reset' })
    if (sessionId === null) return undefined
    let cursor: string | undefined
    const open = () =>
      api.openEvents(
        sessionId,
        {
          onEvent: (event) => { dispatch({ type: 'event', event }) },
          onCursor: (next) => { cursor = next },
          onReset: () => {
            cursor = undefined
            dispatch({ type: 'reset' })
          },
          onSynced: () => { dispatch({ type: 'synced' }) },
          onProblem: (message) => { dispatch({ type: 'problem', message }) },
        },
        cursor,
      )
    let close: (() => void) | null = open()
    const closeStreamForBackForwardCache = () => {
      close?.()
      close = null
    }
    const reopenStream = () => {
      if (close !== null) return
      close = open()
    }
    const returnToPage = (event: PageTransitionEvent) => {
      if (event.persisted) reopenStream()
    }
    window.addEventListener('pagehide', closeStreamForBackForwardCache)
    window.addEventListener('pageshow', returnToPage)
    const stopWatchingVisibility = releaseWhileHidden(closeStreamForBackForwardCache, reopenStream)
    return () => {
      window.removeEventListener('pagehide', closeStreamForBackForwardCache)
      window.removeEventListener('pageshow', returnToPage)
      stopWatchingVisibility()
      close?.()
    }
  }, [api, sessionId])

  return state
}
