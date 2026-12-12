import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TranscriptEvent } from '@mishu/protocol'
import type { EventStreamHandlers } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { MockClock } from '../src/api/mock.ts'

export const MOCK_SESSIONS = ['s-fix-flaky', 's-tracing', 's-review', 's-timers', 's-ci'] as const

export function recordedLog(name: string): TranscriptEvent[] {
  const text = readFileSync(join(import.meta.dirname, 'fixtures', `${name}.events.jsonl`), 'utf8')
  return text.split('\n').filter((line) => line !== '').map((line) => TranscriptEvent.parse(JSON.parse(line)))
}

export function manualClock(start: number) {
  let now = start
  const queue: { at: number; task: () => void }[] = []
  const clock: MockClock = {
    now: () => now,
    later: (ms, task) => { queue.push({ at: now + ms, task }) },
  }
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      queue.sort((a, b) => a.at - b.at)
      const next = queue[0]
      if (next === undefined || next.at > end) break
      queue.shift()
      now = next.at
      next.task()
    }
    now = end
  }
  return { clock, advance }
}

export const MOCK_START = Date.parse('2026-11-10T12:00:00.000Z')

export function mockLog(sessionId: string, settleMs = 30_000): TranscriptEvent[] {
  const { clock, advance } = manualClock(MOCK_START)
  const api = createMockApi(clock)
  const events: TranscriptEvent[] = []
  const handlers: EventStreamHandlers = {
    onEvent: (event) => { events.push(event) },
    onReset: () => undefined,
    onSynced: () => undefined,
    onCursor: () => undefined,
    onProblem: () => undefined,
  }
  const close = api.openEvents(sessionId, handlers)
  advance(settleMs)
  close()
  return events
}
