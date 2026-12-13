import { describe, expect, it } from 'vitest'
import { replay } from '../src/chat/replay.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import { itemsOfMessages } from '../src/conversation/items.ts'
import { segmentItems } from '../src/conversation/work.ts'
import { MOCK_SESSIONS, mockLog, recordedLog } from './chat-sources.ts'
import { viewOfBodies } from './conversation-view.ts'
import golden from './fixtures/reducer-golden.json' with { type: 'json' }

function fromLog(events: ReturnType<typeof recordedLog>) {
  const replayed = replay(events, { attachmentUrl: (id) => `/a/${id}` })
  const messages: MishuMessage[] = replayed.running === null ? replayed.messages : [...replayed.messages, replayed.running]
  const { meta } = replayed.translator
  return { messages, meta, adapted: itemsOfMessages(messages, meta.run, meta.turnEnds) }
}

const cases = [
  { name: 'recorded subagent session', events: recordedLog('subagent-session') },
  ...MOCK_SESSIONS.map((id) => ({ name: `mock ${id}`, events: mockLog(id) })),
]

describe('the items the transcript draws from the Chat messages', () => {
  for (const { name, events } of cases) {
    it(`${name}: the segments and turn ends the reducer drew before it was retired`, () => {
      const { adapted } = fromLog(events)
      const expected = (golden as Record<string, { segments: string[]; turnEnds: unknown[] }>)[name]
      expect(adapted.turnEnds.map(({ at, items, outcome }) => ({ at, items, outcome }))).toEqual(expected?.turnEnds)
      expect(segmentItems(adapted.items).map((segment) => segment.kind)).toEqual(expected?.segments)
    })
  }

  const growing = [
    { kind: 'user', id: 'u1', text: 'go', images: [] },
    { kind: 'status', status: { state: 'running' } },
    { kind: 'reasoning.delta', messageId: 'r1', text: 'hm' },
    { kind: 'tool.start', toolCallId: 't1', toolKind: 'read', title: 'Read a.ts', rawInput: {} },
    { kind: 'assistant.delta', messageId: 'm1', text: 'one' },
  ]
  const logOfBodies = (bodies: Record<string, unknown>[]) => {
    let seq = 0
    return bodies.map((body) => ({ seq: seq++, ts: '2026-11-10T11:58:48.000Z', ...body })) as unknown as ReturnType<typeof recordedLog>
  }

  it('keeps the object of every item whose part did not change when the reply grows', () => {
    const { messages, meta } = fromLog(logOfBodies(growing))
    const before = itemsOfMessages(messages, meta.run, meta.turnEnds).items
    const reply = messages[1] as MishuMessage
    const last = reply.parts.length - 1
    const grown: MishuMessage = { ...reply, parts: reply.parts.map((part, index) => (index === last && part.type === 'text' ? { ...part, text: `${part.text} two` } : part)) }
    const after = itemsOfMessages([messages[0] as MishuMessage, grown], meta.run, meta.turnEnds).items
    expect(after.map((item) => item.type)).toEqual(['user', 'reasoning', 'tool', 'assistant'])
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(after[2]).toBe(before[2])
    expect(after[3]).toMatchObject({ text: 'one two', streaming: true })
    expect(after[3]).not.toBe(before[3])
  })

  it('draws every thinking item of the reply in flight as running, and none once the run ends', () => {
    const { messages } = fromLog(logOfBodies([...growing.slice(0, 3), { kind: 'reasoning.delta', messageId: 'r2', text: 'again' }, { kind: 'assistant.delta', messageId: 'm1', text: 'one' }]))
    const streaming = (run: Parameters<typeof itemsOfMessages>[1]) => itemsOfMessages(messages, run, []).items.flatMap((item) => (item.type === 'reasoning' ? [item.streaming] : []))
    expect(streaming({ state: 'running', since: '2026-11-10T11:58:48.000Z' })).toEqual([true, true])
    expect(streaming({ state: 'idle', stopReason: 'end_turn' })).toEqual([false, false])
  })
})

describe('an error that is the text of an assistant message', () => {
  const failure = { kind: 'error', message: 'Request too large', source: 'agent', messageId: 'm1', notices: ['Falling back.'], retry: { action: 'pick-model' } }

  it('takes the place of the message instead of repeating it', () => {
    const { items } = viewOfBodies([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'assistant.delta', messageId: 'm1', text: 'Request too large' },
      { kind: 'assistant', messageId: 'm1', text: 'Request too large\n\n' },
      failure,
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ])
    expect(items).toEqual([{ type: 'error', message: 'Request too large', notices: ['Falling back.'], pickModel: true }])
  })

  it('is appended when the message it names is not in the transcript', () => {
    const { items } = viewOfBodies([{ kind: 'assistant', messageId: 'other', text: 'kept' }, failure])
    expect(items.map((item) => item.type)).toEqual(['assistant', 'error'])
  })
})
