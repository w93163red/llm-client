import { useEffect, useReducer, useRef, useState } from 'react'
import type { TranscriptEvent } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { releaseWhileHidden } from '../api/tab-visibility.ts'
import { conversationReducer, initialConversation } from '../conversation/reducer.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { forgetConversation, recallConversation, rememberConversation } from './conversation-cache.ts'

export function useConversation(api: Api, sessionId: string | null): ConversationState {
  const [state, dispatch] = useReducer(conversationReducer, initialConversation)
  const [owner, setOwner] = useState(sessionId)
  const resumed = useRef<{ readonly sessionId: string; readonly epoch: string } | null>(null)
  const shown = useRef({ state, epoch: '' })
  if (owner !== sessionId) {
    setOwner(sessionId)
    const back = sessionId === null ? undefined : recallConversation(api, sessionId)
    resumed.current = back === undefined || sessionId === null ? null : { sessionId, epoch: back.epoch }
    dispatch(back === undefined ? { type: 'reset' } : { type: 'restore', state: back.state })
  }
  useEffect(() => {
    shown.current = { state, epoch: shown.current.epoch }
  })

  useEffect(() => {
    if (sessionId === null) {
      dispatch({ type: 'reset' })
      return undefined
    }
    const back = resumed.current?.sessionId === sessionId ? resumed.current : null
    resumed.current = null
    if (back === null) dispatch({ type: 'reset' })
    shown.current = { state: shown.current.state, epoch: back?.epoch ?? '' }
    let cursor: string | undefined = back === null ? undefined : `${back.epoch}.${String(shown.current.state.lastSeq)}`
    let replaying = true
    let queued: TranscriptEvent[] = []
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      clearTimeout(flushTimer)
      flushTimer = undefined
      if (queued.length > 0) dispatch({ type: 'events', events: queued.splice(0) })
    }
    const open = () => {
      replaying = true
      return api.openEvents(
        sessionId,
        {
          onEvent: (event) => {
            if (!replaying) {
              dispatch({ type: 'event', event })
              return
            }
            queued.push(event)
            flushTimer ??= setTimeout(flush, 0)
          },
          onCursor: (next) => {
            cursor = next
            shown.current = { state: shown.current.state, epoch: next.slice(0, next.lastIndexOf('.')) }
          },
          onReset: () => {
            cursor = undefined
            forgetConversation(api, sessionId)
            queued = []
            replaying = true
            dispatch({ type: 'reset' })
          },
          onSynced: () => {
            flush()
            replaying = false
            dispatch({ type: 'synced' })
          },
          onProblem: (message) => { dispatch({ type: 'problem', message }) },
        },
        cursor,
      )
    }
    let close: (() => void) | null = open()
    const closeStreamForBackForwardCache = () => {
      flush()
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
      clearTimeout(flushTimer)
      close?.()
      if (shown.current.epoch !== '' && shown.current.state.synced) rememberConversation(api, sessionId, { state: shown.current.state, epoch: shown.current.epoch })
    }
  }, [api, sessionId])

  return state
}
