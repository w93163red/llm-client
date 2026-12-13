import { useSessionEntry, useSessionSnapshot } from '../chat/use-session-chat.ts'
import type { SessionSnapshot } from '../chat/session-chat.ts'
import type { MishuMessage, RunState, TurnEnd } from '../chat/types.ts'
import { itemsOfMessages } from './items.ts'
import type { ConversationView, ItemList } from './items.ts'

interface Drawn {
  readonly run: RunState
  readonly turnEnds: readonly TurnEnd[]
  readonly list: ItemList
}

const lists = new WeakMap<readonly MishuMessage[], Drawn>()
const views = new WeakMap<SessionSnapshot, ConversationView>()

function listOf({ messages, run, turnEnds }: SessionSnapshot): ItemList {
  const held = lists.get(messages)
  if (held?.run === run && held.turnEnds === turnEnds) return held.list
  const list = itemsOfMessages(messages, run, turnEnds)
  lists.set(messages, { run, turnEnds, list })
  return list
}

/** The shell, the transcript and a subagent session read one snapshot, so they share one set of items. */
function viewOf(snapshot: SessionSnapshot): ConversationView {
  const held = views.get(snapshot)
  if (held !== undefined) return held
  const { lastSeq, run, permissions, title, usage, commands, synced, syncs } = snapshot
  const view: ConversationView = { ...listOf(snapshot), lastSeq, run, permissions, title, usage, commands, synced, syncs }
  views.set(snapshot, view)
  return view
}

export function useChatConversation(sessionId: string | null): ConversationView {
  return viewOf(useSessionSnapshot(useSessionEntry(sessionId)))
}
