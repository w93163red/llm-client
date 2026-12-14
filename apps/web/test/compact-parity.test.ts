import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { compactReplay } from '@mishu/protocol'
import type { EventDraft, TranscriptEvent } from '@mishu/protocol'
import { viewOfEvents } from '../src/conversation/event-view.ts'
import { MOCK_SESSIONS, mockLog, recordedLog } from './chat-sources.ts'

const options = { attachmentUrl: (id: string) => `/a/${id}` }
const view = (events: readonly TranscriptEvent[]) => viewOfEvents(events, options)

const TOOLS = ['t1', 't2', 't3']
const MESSAGES = ['m1', 'm2']

const toolId = fc.constantFrom(...TOOLS)
const text = fc.string({ maxLength: 6 })
const terminal = fc.record({ id: fc.constant('x'), data: fc.option(text, { nil: undefined }), exit: fc.option(fc.constant({ code: 0, signal: null }), { nil: undefined }) }, { requiredKeys: ['id'] })
const draft: fc.Arbitrary<EventDraft> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constant('tool.update' as const), toolCallId: toolId, status: fc.constantFrom('pending', 'in_progress', 'completed', 'failed' as const), content: fc.array(fc.record({ type: fc.constant('text' as const), text }), { maxLength: 1 }), rawInput: fc.option(fc.oneof(fc.constant(null), fc.record({ command: text })), { nil: undefined }), output: fc.option(text, { nil: undefined }), terminal: fc.option(terminal, { nil: undefined }), subagent: fc.option(fc.record({ agentType: fc.constant('a'), tokens: fc.nat(9) }, { requiredKeys: [] }), { nil: undefined }) }, { requiredKeys: ['kind', 'toolCallId', 'status', 'content'] }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('tool.start' as const), toolCallId: toolId, title: text, toolKind: fc.constantFrom('execute', 'read' as const), rawInput: fc.option(fc.record({ command: text }), { nil: undefined }) }, { requiredKeys: ['kind', 'toolCallId', 'title', 'toolKind'] }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('tool.end' as const), toolCallId: toolId, ok: fc.boolean(), output: text, fullOutputLength: fc.nat(9), durationMs: fc.nat(99) }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('assistant.delta' as const), messageId: fc.constantFrom(...MESSAGES), text, parentToolCallId: fc.option(toolId, { nil: undefined }) }, { requiredKeys: ['kind', 'messageId', 'text'] }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('reasoning.delta' as const), messageId: fc.constantFrom(...MESSAGES), text }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('assistant' as const), messageId: fc.constantFrom(...MESSAGES), text }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('usage' as const), used: fc.nat(999), size: fc.constant(1000) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('commands' as const), commands: fc.array(fc.record({ name: fc.constantFrom('a', 'b'), description: text }), { maxLength: 2 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('user' as const), id: fc.uuid(), text, images: fc.constant<never[]>([]) }) },
  { weight: 1, arbitrary: fc.constantFrom<EventDraft>({ kind: 'status', status: { state: 'running' } }, { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('title' as const), text }) },
)

const log = fc.array(draft, { maxLength: 40 }).map((drafts): TranscriptEvent[] => drafts.map((one, index) => ({ ...one, seq: index + 1, ts: `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000Z` })))

const nullInputAfterAnInput: TranscriptEvent[] = [
  { seq: 1, ts: '2026-01-01T00:00:00.000Z', kind: 'tool.start', toolCallId: 't3', title: '', toolKind: 'execute' },
  { seq: 2, ts: '2026-01-01T00:00:01.000Z', kind: 'tool.update', toolCallId: 't3', status: 'pending', content: [], rawInput: { command: '' } },
  { seq: 3, ts: '2026-01-01T00:00:02.000Z', kind: 'tool.update', toolCallId: 't3', status: 'pending', content: [], rawInput: null },
]

describe('what the client makes of a replay the server compacted', () => {
  const logs: [string, () => TranscriptEvent[]][] = [['recorded subagent session', () => recordedLog('subagent-session')], ...MOCK_SESSIONS.map((id): [string, () => TranscriptEvent[]] => [`mock ${id}`, () => mockLog(id)])]
  it.each(logs)('%s: the view is the same', (_name, load) => {
    const events = load()
    expect(view(compactReplay(events))).toEqual(view(events))
  })

  it('a long generated session with tool terminals, deltas and usage: the view is the same and the log is much shorter', () => {
    const events: TranscriptEvent[] = [{ seq: 1, ts: '2026-01-01T00:00:00.000Z', kind: 'user', id: 'u1', text: 'go', images: [] }, { seq: 2, ts: '2026-01-01T00:00:00.000Z', kind: 'status', status: { state: 'running' } }]
    for (let tool = 0; tool < 200; tool++) {
      const toolCallId = `tool-${String(tool)}`
      events.push({ seq: events.length + 1, ts: '2026-01-01T00:00:01.000Z', kind: 'tool.start', toolCallId, title: 'Run', toolKind: 'execute', rawInput: { command: `echo ${String(tool)}` } })
      for (let chunk = 0; chunk < 6; chunk++) {
        events.push({ seq: events.length + 1, ts: '2026-01-01T00:00:02.000Z', kind: 'tool.update', toolCallId, status: 'in_progress', content: [], terminal: { id: toolCallId, data: `line ${String(chunk)}\n` } })
        if (chunk % 3 === 0) events.push({ seq: events.length + 1, ts: '2026-01-01T00:00:02.000Z', kind: 'usage', used: events.length, size: 1000 })
      }
      events.push({ seq: events.length + 1, ts: '2026-01-01T00:00:03.000Z', kind: 'tool.end', toolCallId, ok: true, output: 'done', fullOutputLength: 4, durationMs: 1000 })
      for (const word of ['one ', 'two ', 'three ', 'four']) events.push({ seq: events.length + 1, ts: '2026-01-01T00:00:03.000Z', kind: 'assistant.delta', messageId: `m-${String(tool)}`, text: word })
    }
    events.push({ seq: events.length + 1, ts: '2026-01-01T00:00:04.000Z', kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
    const compact = compactReplay(events)
    expect(compact.length).toBeLessThan(events.length / 2)
    expect(view(compact)).toEqual(view(events))
  })

  it('any generated log: the view is the same', () => {
    fc.assert(fc.property(log, (events) => {
      expect(view(compactReplay(events))).toEqual(view(events))
    }), { numRuns: 400, examples: [[nullInputAfterAnInput]] })
  })

  it('any generated log cut anywhere: the events before the cut as they were sent, then the rest compacted, give the same view', () => {
    fc.assert(fc.property(log, fc.nat(40), (events, cut) => {
      const at = Math.min(cut, events.length)
      expect(view([...events.slice(0, at), ...compactReplay(events.slice(at))])).toEqual(view(events))
    }), { numRuns: 400 })
  })
})
