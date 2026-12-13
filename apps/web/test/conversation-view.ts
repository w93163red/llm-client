import { TranscriptEvent } from '@mishu/protocol'
import { viewOfEvents } from '../src/conversation/event-view.ts'
import type { ConversationView } from '../src/conversation/items.ts'

const TS = '2026-11-10T11:58:48.000Z'

export const EMPTY_VIEW: ConversationView = viewOfEvents([], { attachmentUrl: (id) => `/a/${id}` })

export const UNSYNCED_VIEW: ConversationView = { ...EMPTY_VIEW, synced: false }

export function eventsOf(bodies: readonly Record<string, unknown>[], { start = 0, ts = TS }: { start?: number; ts?: string | ((index: number) => string) } = {}): TranscriptEvent[] {
  return bodies.map((body, index) => TranscriptEvent.parse({ seq: start + index, ts: typeof ts === 'string' ? ts : ts(index), ...body }))
}

export function viewOf(events: readonly TranscriptEvent[], { synced = true }: { synced?: boolean } = {}): ConversationView {
  const view = viewOfEvents(events, { attachmentUrl: (id) => `/a/${id}` })
  return synced ? view : { ...view, synced: false }
}

export const viewOfBodies = (bodies: readonly Record<string, unknown>[], options: { start?: number; ts?: string | ((index: number) => string); synced?: boolean } = {}): ConversationView => viewOf(eventsOf(bodies, options), options)
