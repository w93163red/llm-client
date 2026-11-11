import { TranscriptEvent } from '@mishu/protocol'

export function eventStream(start = 0) {
  let seq = start
  return (body: Record<string, unknown>): TranscriptEvent =>
    TranscriptEvent.parse({ seq: seq++, ts: '2026-11-10T10:00:00.000Z', ...body })
}
