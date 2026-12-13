import { describe, expect, it } from 'vitest'
import { segmentKey } from '../src/components/TranscriptRow.tsx'
import { segmentItems } from '../src/conversation/work.ts'
import { viewOfBodies } from './conversation-view.ts'

describe('the keys of the transcript rows', () => {
  it('keys the replies of one agent message apart when a tool falls between its chunks', () => {
    const { items } = viewOfBodies([
      { kind: 'user', id: 'u1', text: 'go', images: [] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'assistant.delta', messageId: 'm1', text: 'Before. ' },
      { kind: 'tool.start', toolCallId: 't1', toolKind: 'read', title: 'Read a.ts', rawInput: {} },
      { kind: 'tool.end', toolCallId: 't1', ok: true, output: '', fullOutputLength: 0, durationMs: 1 },
      { kind: 'assistant.delta', messageId: 'm1', text: 'After.' },
      { kind: 'assistant', messageId: 'm1', text: 'Before. After.' },
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ])
    const replies = items.flatMap((item) => (item.type === 'assistant' ? [[item.messageId, item.key, item.text]] : []))
    expect(replies).toEqual([['m1', 'm1', 'Before. '], ['m1', 'm1:1', 'After.']])
    const keys = segmentItems(items).map((segment, index) => segmentKey(segment, index))
    expect(keys).toEqual(['u1', 'm1', 'tool:t1', 'm1:1'])
  })
})
