import type { TranscriptEvent } from '@mishu/protocol'
import { replay } from '../chat/replay.ts'
import type { TranslatorOptions } from '../chat/translate.ts'
import { itemsOfMessages } from './items.ts'
import type { ConversationView } from './items.ts'

export function viewOfEvents(events: readonly TranscriptEvent[], options: TranslatorOptions): ConversationView {
  const replayed = replay(events, options)
  const messages = replayed.running === null ? replayed.messages : [...replayed.messages, replayed.running]
  const { meta } = replayed.translator
  const { items, turnEnds } = itemsOfMessages(messages, meta.run, meta.turnEnds)
  return { items, turnEnds, lastSeq: meta.lastSeq, run: meta.run, permissions: meta.permissions, title: meta.title, usage: meta.usage, commands: meta.commands, synced: true, syncs: 0 }
}
