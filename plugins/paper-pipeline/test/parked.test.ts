import { describe, expect, it } from 'vitest'
import type { SessionView, TranscriptEvent } from '@mishu/protocol'
import { hasEnded, isParked, PARKED_QUIET_MS } from '../src/driver.ts'

const at = Date.parse('2026-11-27T10:00:00.000Z')
const tool = (title: string, ms: number): TranscriptEvent => ({ seq: 1, ts: new Date(ms).toISOString(), kind: 'tool.start', toolCallId: 't1', title, toolKind: 'other' }) as TranscriptEvent
const said = (ms: number): TranscriptEvent => ({ seq: 2, ts: new Date(ms).toISOString(), kind: 'assistant', messageId: 'm1', text: 'waiting' }) as TranscriptEvent
const session = (status: SessionView['status'], endedAt?: string): SessionView => ({ status, ...(endedAt === undefined ? {} : { delegation: { endedAt } }) }) as SessionView

describe('a session parked behind a monitor or a wake-up', () => {
  it('is parked while its last event is younger than the quiet window, for Monitor and for ScheduleWakeup', () => {
    for (const title of ['Monitor', 'ScheduleWakeup']) {
      expect(isParked(session('idle'), [tool(title, at), said(at + 1000)], at + PARKED_QUIET_MS - 1)).toBe(true)
    }
  })

  it('is not parked once the quiet window passed, when the session is closed, or when no parking tool ran', () => {
    expect(isParked(session('idle'), [tool('Monitor', at)], at + PARKED_QUIET_MS)).toBe(false)
    expect(isParked(session('closed'), [tool('Monitor', at)], at + 1000)).toBe(false)
    expect(isParked(session('idle'), [tool('Bash', at)], at + 1000)).toBe(false)
  })

  it('has not ended while parked, even when its delegation ended, and has ended after the window', () => {
    const events = [tool('Monitor', at)]
    const ended = session('idle', new Date(at).toISOString())
    expect(hasEnded(ended, events, at + 1000)).toBe(false)
    expect(hasEnded(ended, events, at + PARKED_QUIET_MS)).toBe(true)
  })
})
