import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { replay } from '../src/chat/replay.ts'
import type { Replayed } from '../src/chat/replay.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import { canonOfMessages } from './chat-canon.ts'
import { MOCK_SESSIONS, mockLog, recordedLog } from './chat-sources.ts'
import golden from './fixtures/reducer-golden.json' with { type: 'json' }

const withRunningTurn = (replayed: Replayed): MishuMessage[] => (replayed.running === null ? replayed.messages : [...replayed.messages, replayed.running])

const digest = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12)

const cases = [
  { name: 'recorded subagent session', events: recordedLog('subagent-session') },
  ...MOCK_SESSIONS.map((id) => ({ name: `mock ${id}`, events: mockLog(id) })),
] as const

describe('what the translator makes of the recorded and mock sessions', () => {
  for (const { name, events } of cases) {
    it(`${name}: replay carries the content the reducer produced before it was retired`, () => {
      const replayed = replay(events, { attachmentUrl: (id) => `/a/${id}` })
      expect(events.length).toBeGreaterThan(3)
      const canon = canonOfMessages(withRunningTurn(replayed))
      expect(canon.map((entry) => ({ kind: entry.kind, digest: digest(entry) }))).toEqual((golden as Record<string, { canon: unknown[] }>)[name]?.canon)
    })
  }
})
