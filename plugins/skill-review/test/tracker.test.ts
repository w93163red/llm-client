import { describe, expect, it } from 'vitest'
import type { TranscriptEvent, TurnOutcome } from '@mishu/protocol'
import { SessionTracker } from '../src/tracker.ts'

const LIBRARY = '/home/ling/.mishu/skills'

function turn(tracker: SessionTracker, calls: number, outcome: TurnOutcome) {
  const events: TranscriptEvent[] = [
    ...Array.from({ length: calls }, (_, index): TranscriptEvent => ({ seq: index + 1, ts: '2026-11-11T00:00:00.000Z', kind: 'tool.start', toolCallId: `t${String(index)}`, title: 'Read', toolKind: 'read', rawInput: {} })),
    { seq: calls + 1, ts: '2026-11-11T00:00:01.000Z', kind: 'status', status: { state: 'idle', stopReason: outcome } },
  ]
  return events.map((event) => tracker.feed(event, LIBRARY, 3)).at(-1)
}

describe('SessionTracker at a turn end', () => {
  it.each([['end_turn', 'due'], ['max_tokens', 'due'], ['cancelled', null], ['failed', null]] as const)('a turn with enough tool calls that ends %s signals %s', (outcome, signal) => {
    expect(turn(new SessionTracker(), 3, outcome)).toBe(signal)
  })
})
