import type { TranscriptEvent, TranscriptEventOf } from '@mishu/protocol'

export const delta: TranscriptEvent = {
  seq: 1,
  ts: '2026-11-10T22:41:00.000Z',
  kind: 'assistant.delta',
  messageId: 'm1',
  text: 'hel',
}

export const wrongKind: TranscriptEvent = {
  seq: 2,
  ts: '2026-11-10T22:41:00.000Z',
  // @ts-expect-error "assistant.chunk" is not a transcript event kind
  kind: 'assistant.chunk',
  messageId: 'm1',
  text: 'lo',
}

export const wrongBodyForKind: TranscriptEventOf<'tool.end'> = {
  seq: 3,
  ts: '2026-11-10T22:41:00.000Z',
  kind: 'tool.end',
  toolCallId: 'call-1',
  // @ts-expect-error tool.end carries ok, not status
  status: 'completed',
  ok: true,
  output: '',
  fullOutputLength: 0,
  durationMs: 1,
}
