import { afterEach, describe, expect, it } from 'vitest'
import { replay } from '../src/chat/replay.ts'
import { SessionChat } from '../src/chat/session-chat.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import { canonOfMessages } from './chat-canon.ts'
import { fakeServer, tick } from './chat-harness.ts'
import { MOCK_SESSIONS, mockLog, recordedLog } from './chat-sources.ts'

const opened: SessionChat[] = []
afterEach(() => {
  for (const session of opened.splice(0)) session.dispose()
})

const options = { attachmentUrl: (id: string) => `/attachments/${id}` }

function whole(events: Parameters<typeof replay>[0]): MishuMessage[] {
  const replayed = replay(events, options)
  return replayed.running === null ? replayed.messages : [...replayed.messages, replayed.running]
}

const cases = [
  { name: 'recorded subagent session', events: recordedLog('subagent-session') },
  ...MOCK_SESSIONS.map((id) => ({ name: `mock ${id}`, events: mockLog(id) })),
]

describe('events that arrive live build what a reload builds', () => {
  for (const { name, events } of cases) {
    it(`${name}: played event by event into an empty session`, async () => {
      const server = fakeServer()
      const session = new SessionChat(server.api, 's1')
      session.retain()
      opened.push(session)
      await server.replay([])
      await server.play(events)
      expect(canonOfMessages(session.chat.messages)).toEqual(canonOfMessages(whole(events)))
      expect(session.getSnapshot().lastSeq).toBe(events.at(-1)?.seq)
    })

    it(`${name}: a reload in the middle of the log, then the rest live`, async () => {
      for (const cut of [Math.floor(events.length / 3), Math.floor((2 * events.length) / 3)]) {
        const server = fakeServer()
        const session = new SessionChat(server.api, 's1')
        session.retain()
        await server.replay(events.slice(0, cut))
        await server.play(events.slice(cut))
        expect(canonOfMessages(session.chat.messages)).toEqual(canonOfMessages(whole(events)))
        session.dispose()
        await tick()
      }
    })
  }
})
