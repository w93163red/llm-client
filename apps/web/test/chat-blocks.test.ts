import { describe, expect, it } from 'vitest'
import { replay } from '../src/chat/replay.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import { blocksOfMessages } from '../src/conversation/chat-blocks.ts'
import { segmentBlocks } from '../src/conversation/work.ts'
import { canonOfBlocks, reduce } from './chat-canon.ts'
import { MOCK_SESSIONS, mockLog, recordedLog } from './chat-sources.ts'

function fromLog(events: ReturnType<typeof recordedLog>) {
  const replayed = replay(events, { attachmentUrl: (id) => `/a/${id}` })
  const messages: MishuMessage[] = replayed.running === null ? replayed.messages : [...replayed.messages, replayed.running]
  const { meta } = replayed.translator
  return { messages, meta, adapted: blocksOfMessages(messages, meta.run, meta.turnEnds) }
}

const cases = [
  { name: 'recorded subagent session', events: recordedLog('subagent-session') },
  ...MOCK_SESSIONS.map((id) => ({ name: `mock ${id}`, events: mockLog(id) })),
]

describe('the blocks the transcript draws from the Chat messages', () => {
  for (const { name, events } of cases) {
    it(`${name}: the same segments and turn ends as the reducer`, () => {
      const reduced = reduce(events)
      const { adapted } = fromLog(events)
      expect(adapted.turnEnds).toEqual(reduced.turnEnds)
      const [chatSegments, reducerSegments] = [segmentBlocks(adapted.blocks), segmentBlocks(reduced.blocks)]
      expect(chatSegments.length).toBe(reducerSegments.length)
      expect(chatSegments.map((segment) => segment.kind)).toEqual(reducerSegments.map((segment) => segment.kind))
      const kinds = (blocks: typeof reduced.blocks) => canonOfBlocks(blocks).map((canon) => canon.kind)
      expect(kinds(adapted.blocks)).toEqual(kinds(reduced.blocks))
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

  it('keeps the object of every block whose part did not change when the reply grows', () => {
    const { messages, meta } = fromLog(logOfBodies(growing))
    const before = blocksOfMessages(messages, meta.run, meta.turnEnds).blocks
    const reply = messages[1] as MishuMessage
    const last = reply.parts.length - 1
    const grown: MishuMessage = { ...reply, parts: reply.parts.map((part, index) => (index === last && part.type === 'text' ? { ...part, text: `${part.text} two` } : part)) }
    const after = blocksOfMessages([messages[0] as MishuMessage, grown], meta.run, meta.turnEnds).blocks
    expect(after.map((block) => block.type)).toEqual(['user', 'reasoning', 'tool', 'assistant'])
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(after[2]).toBe(before[2])
    expect(after[3]).toMatchObject({ text: 'one two', streaming: true })
    expect(after[3]).not.toBe(before[3])
  })

  it('draws every thinking block of the reply in flight as running, and none once the run ends', () => {
    const { messages } = fromLog(logOfBodies([...growing.slice(0, 3), { kind: 'reasoning.delta', messageId: 'r2', text: 'again' }, { kind: 'assistant.delta', messageId: 'm1', text: 'one' }]))
    const streaming = (run: Parameters<typeof blocksOfMessages>[1]) => blocksOfMessages(messages, run, []).blocks.flatMap((block) => (block.type === 'reasoning' ? [block.streaming] : []))
    expect(streaming({ state: 'running', since: '2026-11-10T11:58:48.000Z' })).toEqual([true, true])
    expect(streaming({ state: 'idle', stopReason: 'end_turn' })).toEqual([false, false])
  })
})
