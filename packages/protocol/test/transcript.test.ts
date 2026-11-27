import { describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'

describe('TranscriptEvent', () => {
  it('parses a tool.end event with its envelope', () => {
    const parsed = TranscriptEvent.parse({
      seq: 7,
      ts: '2026-11-10T22:41:00.000Z',
      kind: 'tool.end',
      toolCallId: 'call-1',
      ok: true,
      output: 'done',
      fullOutputLength: 4,
      durationMs: 12,
    })
    expect(parsed).toEqual({
      seq: 7,
      ts: '2026-11-10T22:41:00.000Z',
      kind: 'tool.end',
      toolCallId: 'call-1',
      ok: true,
      output: 'done',
      fullOutputLength: 4,
      durationMs: 12,
    })
  })

  it('rejects an unknown kind at the kind field', () => {
    const result = TranscriptEvent.safeParse({ seq: 1, ts: '2026-11-10T22:41:00.000Z', kind: 'assistant.chunk', text: 'hi' })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['kind']])
  })

  it('rejects a fractional seq', () => {
    const result = TranscriptEvent.safeParse({
      seq: 1.5,
      ts: '2026-11-10T22:41:00.000Z',
      kind: 'title',
      text: 'Fix the build',
    })
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['seq']])
  })

  it('requires a stop reason only once the run is idle', () => {
    const base = { seq: 3, ts: '2026-11-10T22:41:00.000Z', kind: 'status' }
    expect(TranscriptEvent.safeParse({ ...base, status: { state: 'running' } }).success).toBe(true)
    expect(TranscriptEvent.safeParse({ ...base, status: { state: 'idle', stopReason: 'end_turn' } }).success).toBe(true)
    expect(TranscriptEvent.safeParse({ ...base, status: { state: 'idle' } }).success).toBe(false)
  })

  it('names a failed turn as its own outcome and rejects an unknown one', () => {
    const base = { seq: 3, ts: '2026-11-10T22:41:00.000Z', kind: 'status' }
    expect(TranscriptEvent.safeParse({ ...base, status: { state: 'idle', stopReason: 'failed' } }).success).toBe(true)
    expect(TranscriptEvent.safeParse({ ...base, status: { state: 'idle', stopReason: 'crashed' } }).success).toBe(false)
  })

  it('reads the parent tool call of a subagent step, and an old event without one', () => {
    const base = { seq: 1, ts: '2026-11-10T22:41:00.000Z' }
    const withParent = TranscriptEvent.parse({ ...base, kind: 'tool.start', toolCallId: 'c1', title: 'Read', toolKind: 'read', parentToolCallId: 'k1' })
    const old = TranscriptEvent.parse({ ...base, kind: 'tool.start', toolCallId: 'c1', title: 'Read', toolKind: 'read' })
    expect(withParent.kind === 'tool.start' ? withParent.parentToolCallId : null).toBe('k1')
    expect(old.kind === 'tool.start' ? old.parentToolCallId : null).toBeUndefined()
    expect(TranscriptEvent.safeParse({ ...base, kind: 'assistant', messageId: 'm', text: 'x', parentToolCallId: '' }).success).toBe(false)
  })

  it('carries a parent on text, thinking and plan events, and an input on a tool update', () => {
    const base = { seq: 1, ts: '2026-11-10T22:41:00.000Z', parentToolCallId: 'k1' }
    for (const body of [
      { kind: 'assistant.delta', messageId: 'm', text: 'x' },
      { kind: 'assistant', messageId: 'm', text: 'x' },
      { kind: 'reasoning.delta', messageId: 'm', text: 'x' },
      { kind: 'plan', entries: [] },
    ]) expect(TranscriptEvent.parse({ ...base, ...body })).toMatchObject({ parentToolCallId: 'k1' })
    expect(TranscriptEvent.parse({ seq: 1, ts: base.ts, kind: 'tool.update', toolCallId: 'c', status: 'pending', content: [], rawInput: { subagent_type: 'Explore' } })).toMatchObject({ rawInput: { subagent_type: 'Explore' } })
  })
})
