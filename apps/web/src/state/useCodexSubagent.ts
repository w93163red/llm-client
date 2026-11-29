import { useEffect, useState } from 'react'
import { SubagentEventsResponse } from '@mishu/protocol'
import { conversationReducer, initialConversation } from '../conversation/reducer.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { useMaybeApi } from './api-context.tsx'

interface Snapshot {
  path: string
  state: ConversationState | null
  error: string | null
}

export function useCodexSubagent(sessionId: string, toolCallId: string | null, running: boolean) {
  const api = useMaybeApi()
  const path = toolCallId === null ? null : `/api/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(toolCallId)}/events`
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (path === null || api === null) return
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const { events } = SubagentEventsResponse.parse(await api.request(path, 'GET'))
        if (!current) return
        const state = events.reduce((result, event) => conversationReducer(result, { type: 'event', event }), initialConversation)
        setSnapshot({ path, state: { ...state, synced: true }, error: null })
      } catch (error) {
        if (!current) return
        const message = error instanceof Error ? error.message : 'Could not load the Codex thread.'
        setSnapshot((previous) => ({ path, state: previous?.path === path ? previous.state : null, error: message }))
      }
      if (running) timer = setTimeout(() => { void refresh() }, 5000)
    }
    void refresh()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [api, path, running, attempt])

  return { snapshot: snapshot?.path === path ? snapshot : null, retry: () => { setAttempt((value) => value + 1) } }
}
