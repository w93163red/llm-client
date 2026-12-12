import { useDeferredValue, useMemo } from 'react'
import { useSessionChat } from '../chat/use-session-chat.ts'
import { blocksOfMessages } from './chat-blocks.ts'
import type { ConversationState } from './reducer.ts'

/**
 * The Chat and the session's meta (run state, turn ends, permissions) reach React in separate renders:
 * the user message before the run starts, the idle state before the error that ended the turn. The
 * reducer saw the events of one network chunk together, so the composer's checks (a rejected prompt,
 * a finished turn) assume a state that is whole. A deferred value is rendered only after every update of
 * the same task has landed, so the transcript and the composer never see half of an event.
 */
export function useChatConversation(sessionId: string): ConversationState {
  const { messages, turnEnds, lastSeq, run, permissions, title, usage, commands, synced, syncs } = useSessionChat(sessionId)
  const latest = useMemo(
    () => ({ sessionId, chat: { messages, turnEnds, lastSeq, run, permissions, title, usage, commands, synced, syncs } }),
    [sessionId, messages, turnEnds, lastSeq, run, permissions, title, usage, commands, synced, syncs],
  )
  const deferred = useDeferredValue(latest)
  const whole = deferred.sessionId === sessionId ? deferred.chat : latest.chat
  const drawn = useMemo(() => blocksOfMessages(whole.messages, whole.run, whole.turnEnds), [whole.messages, whole.run, whole.turnEnds])
  return useMemo(
    () => ({ ...drawn, lastSeq: whole.lastSeq, run: whole.run, permissions: whole.permissions, title: whole.title, usage: whole.usage, commands: whole.commands, synced: whole.synced, syncs: whole.syncs }),
    [drawn, whole],
  )
}
