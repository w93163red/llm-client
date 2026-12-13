import { useDeferredValue, useMemo } from 'react'
import { useSessionChat } from '../chat/use-session-chat.ts'
import { itemsOfMessages } from './items.ts'
import type { ConversationView } from './items.ts'

function useWholeEventValue<T>(sessionId: string, value: T): T {
  const latest = useMemo(() => ({ sessionId, value }), [sessionId, value])
  const deferred = useDeferredValue(latest)
  return deferred.sessionId === sessionId ? deferred.value : value
}

export function useChatConversation(sessionId: string): ConversationView {
  const { messages, turnEnds, lastSeq, run, permissions, title, usage, commands, synced, syncs } = useSessionChat(sessionId)
  const live = useMemo(
    () => ({ messages, turnEnds, lastSeq, run, permissions, title, usage, commands, synced, syncs }),
    [messages, turnEnds, lastSeq, run, permissions, title, usage, commands, synced, syncs],
  )
  const whole = useWholeEventValue(sessionId, live)
  const drawn = useMemo(() => itemsOfMessages(whole.messages, whole.run, whole.turnEnds), [whole.messages, whole.run, whole.turnEnds])
  return useMemo(
    () => ({ ...drawn, lastSeq: whole.lastSeq, run: whole.run, permissions: whole.permissions, title: whole.title, usage: whole.usage, commands: whole.commands, synced: whole.synced, syncs: whole.syncs }),
    [drawn, whole],
  )
}
