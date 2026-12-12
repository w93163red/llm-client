import { describe, expect, it } from 'vitest'
import { emptyMessage, MessageBuilder } from '../src/chat/builder.ts'
import { replay } from '../src/chat/replay.ts'
import type { Replayed } from '../src/chat/replay.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import type { TranscriptEvent } from '@mishu/protocol'
import { canonOfBlocks, canonOfMessages, reduce } from './chat-canon.ts'
import type { Canon } from './chat-canon.ts'
import { MOCK_SESSIONS, mockLog, recordedLog } from './chat-sources.ts'

function withRunningTurn(replayed: Replayed): MishuMessage[] {
  if (replayed.inflight === null) return replayed.messages
  const builder = new MessageBuilder(emptyMessage(''))
  for (const chunk of replayed.inflight) builder.apply(chunk)
  return [...replayed.messages, builder.message]
}

function streamedTextOfShortFinals(events: readonly TranscriptEvent[]): Map<string, string> {
  const streamed = new Map<string, string>()
  const longer = new Map<string, string>()
  for (const event of events) {
    if (event.kind === 'assistant.delta') streamed.set(event.messageId, (streamed.get(event.messageId) ?? '') + event.text)
    if (event.kind === 'assistant') {
      const text = streamed.get(event.messageId)
      if (text !== undefined && text.length > event.text.length && text.startsWith(event.text)) longer.set(event.messageId, text)
    }
  }
  return longer
}

const keepStreamed = (canon: Canon[], longer: ReadonlyMap<string, string>): Canon[] =>
  canon.map((item) => {
    if (item.kind === 'assistant') return { ...item, text: longer.get(item.messageId) ?? item.text }
    return item.kind === 'tool' ? { ...item, children: keepStreamed(item.children, longer) } : item
  })

const cases = [
  { name: 'recorded subagent session', events: recordedLog('subagent-session'), shortFinals: ['msg_011ChVvy4NoQZtVbVgva3wAH'] },
  ...MOCK_SESSIONS.map((id) => ({ name: `mock ${id}`, events: mockLog(id), shortFinals: [] as string[] })),
]

describe('translator against the reducer', () => {
  for (const { name, events, shortFinals } of cases) {
    it(`${name}: replay carries the content of the reducer's blocks`, () => {
      const state = reduce(events)
      const replayed = replay(events, { attachmentUrl: (id) => `/a/${id}` })
      expect(events.length).toBeGreaterThan(3)
      const longer = streamedTextOfShortFinals(events)
      expect([...longer.keys()]).toEqual(shortFinals)
      expect(canonOfMessages(withRunningTurn(replayed))).toEqual(keepStreamed(canonOfBlocks(state.blocks), longer))
    })
  }
})
