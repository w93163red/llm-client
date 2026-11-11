import type { LiveStatus } from '@mishu/protocol'

export type LiveInput = 'open' | 'prompt' | 'permission-requested' | 'permission-answered' | 'done' | 'fail' | 'close'

export const LIVE_TRANSITIONS = {
  closed: { open: 'idle' },
  idle: { prompt: 'running', close: 'closed' },
  running: { 'permission-requested': 'needs-permission', done: 'idle', fail: 'failed', close: 'closed' },
  'needs-permission': { 'permission-answered': 'running', done: 'idle', fail: 'failed', close: 'closed' },
  // A failed prompt leaves the agent session usable; a lost adapter needs `open` first.
  failed: { prompt: 'running', open: 'idle', close: 'closed' },
} as const satisfies Record<LiveStatus, Partial<Record<LiveInput, LiveStatus>>>

export function nextStatus(from: LiveStatus, input: LiveInput): LiveStatus {
  const row: Partial<Record<LiveInput, LiveStatus>> = LIVE_TRANSITIONS[from]
  const to = row[input]
  if (to === undefined) throw new Error(`session is ${from}; "${input}" is not allowed`)
  return to
}
