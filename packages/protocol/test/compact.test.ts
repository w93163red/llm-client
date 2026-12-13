import { describe, expect, it } from 'vitest'
import { compactReplay } from '@mishu/protocol'
import type { TranscriptEvent } from '@mishu/protocol'

const at = (seq: number) => ({ seq, ts: '2026-01-01T00:00:00.000Z' })
const start = (seq: number, toolCallId = 't'): TranscriptEvent => ({ ...at(seq), kind: 'tool.start', toolCallId, title: 'Run', toolKind: 'execute' })
const update = (seq: number, fields: Partial<Extract<TranscriptEvent, { kind: 'tool.update' }>> = {}, toolCallId = 't'): Extract<TranscriptEvent, { kind: 'tool.update' }> => ({
  ...at(seq),
  kind: 'tool.update',
  toolCallId,
  status: 'in_progress',
  content: [],
  ...fields,
})
const delta = (seq: number, text: string, messageId = 'm'): Extract<TranscriptEvent, { kind: 'assistant.delta' }> => ({ ...at(seq), kind: 'assistant.delta', messageId, text })
const usage = (seq: number): TranscriptEvent => ({ ...at(seq), kind: 'usage', used: seq, size: 100 })
const commands = (seq: number): TranscriptEvent => ({ ...at(seq), kind: 'commands', commands: [{ name: `c${String(seq)}`, description: '' }] })
const status = (seq: number): TranscriptEvent => ({ ...at(seq), kind: 'status', status: { state: 'running' } })

const seqs = (events: readonly TranscriptEvent[]) => events.map((event) => event.seq)

describe('compactReplay', () => {
  it('drops every usage and commands event but the last of its kind', () => {
    expect(seqs(compactReplay([usage(1), commands(2), status(3), usage(4), commands(5), usage(6)]))).toEqual([3, 5, 6])
  })

  it('folds a run of updates of a started tool into one event at the last seq', () => {
    const out = compactReplay([start(1), update(2), update(3), update(4), status(5)])
    expect(seqs(out)).toEqual([1, 4, 5])
  })

  it('keeps the first update of a tool the log has not started, because it may open the message', () => {
    expect(seqs(compactReplay([update(1), update(2), update(3)]))).toEqual([1, 3])
  })

  it('folds updates across a dropped usage event, not across an event that stays', () => {
    expect(seqs(compactReplay([start(1), update(2), usage(3), update(4), usage(5)]))).toEqual([1, 4, 5])
    expect(seqs(compactReplay([start(1), update(2), status(3), update(4)]))).toEqual([1, 2, 3, 4])
  })

  it('does not fold updates of two tools into each other', () => {
    expect(seqs(compactReplay([start(1, 'a'), start(2, 'b'), update(3, {}, 'a'), update(4, {}, 'b'), update(5, {}, 'a')]))).toEqual([1, 2, 3, 4, 5])
  })

  it('folds a tool update the way the translator applies two in a row', () => {
    const [, folded] = compactReplay([
      start(1),
      update(2, { status: 'in_progress', rawInput: { command: 'ls' }, terminal: { id: 't', data: 'a' }, subagent: { agentType: 'x' } }),
      update(3, { status: 'completed', content: [{ type: 'text', text: 'done' }], output: 'out', terminal: { id: 't', data: 'b', exit: { code: 0, signal: null } }, subagent: { tokens: 5 } }),
      update(4, { status: 'completed', terminal: { id: 't', data: 'c' } }),
    ])
    expect(folded).toEqual({
      ...at(4),
      kind: 'tool.update',
      toolCallId: 't',
      status: 'completed',
      rawInput: { command: 'ls' },
      content: [{ type: 'text', text: 'done' }],
      output: 'out',
      terminal: { id: 't', data: 'abc', exit: { code: 0, signal: null } },
      subagent: { agentType: 'x', tokens: 5 },
    })
  })

  it('keeps an update with a null rawInput apart, because the translator shows no change from an unset input to null once an input in between is folded away', () => {
    expect(seqs(compactReplay([start(1), update(2, { rawInput: { a: 1 } }), update(3, { rawInput: null })]))).toEqual([1, 2, 3])
  })

  it('keeps the earlier rawInput when the later update has none', () => {
    expect(compactReplay([start(1), update(2, { rawInput: { a: 1 } }), update(3)])[1]).toMatchObject({ rawInput: { a: 1 } })
  })

  it('folds a run of deltas of one message into the first delta and one event at the last seq', () => {
    const out = compactReplay([delta(1, 'a'), delta(2, 'b'), delta(3, 'c'), delta(4, 'd')])
    expect(seqs(out)).toEqual([1, 4])
    expect(out[1]).toMatchObject({ text: 'bcd' })
  })

  it('does not fold deltas of different messages, kinds or parents', () => {
    const out = compactReplay([delta(1, 'a', 'm1'), delta(2, 'b', 'm2'), delta(3, 'c', 'm2'), { ...at(4), kind: 'reasoning.delta', messageId: 'm2', text: 'r' }, { ...delta(5, 'd', 'm2'), parentToolCallId: 'p' }])
    expect(seqs(out)).toEqual([1, 2, 3, 4, 5])
    expect(seqs(compactReplay([delta(1, 'a'), delta(2, 'b'), { ...delta(3, 'c'), parentToolCallId: 'p' }]))).toEqual([1, 2, 3])
  })

  it('does not fold events whose envelope differs', () => {
    const out = compactReplay([start(1), update(2), { ...update(3), replayed: true }, { ...update(4), replayed: true }])
    expect(seqs(out)).toEqual([1, 2, 4])
  })

  it('keeps the last event of the log as the last event, and every kept seq ascending', () => {
    const log = [start(1), update(2), update(3), usage(4), delta(5, 'a'), delta(6, 'b'), delta(7, 'c'), commands(8), usage(9), update(10)]
    const out = compactReplay(log)
    expect(out.at(-1)?.seq).toBe(10)
    expect(seqs(out)).toEqual([...seqs(out)].sort((a, b) => a - b))
  })

  it('returns an empty list for an empty log and leaves the input untouched', () => {
    const log = [start(1), update(2), update(3)]
    const copy = structuredClone(log)
    expect(compactReplay([])).toEqual([])
    compactReplay(log)
    expect(log).toEqual(copy)
  })
})
