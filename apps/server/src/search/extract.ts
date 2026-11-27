import { MARK_CLOSE, MARK_OPEN } from '@mishu/protocol'
import type { SearchHitKind, TranscriptEvent } from '@mishu/protocol'

export interface DocDraft {
  readonly seq: number
  readonly kind: SearchHitKind
  readonly ts: string
  readonly anchor: string
  readonly text: string
}

const MAX_TEXT = 32_000

function replaceSnippetMarkers(text: string): string {
  return text.replaceAll(MARK_OPEN, '\uFFFD').replaceAll(MARK_CLOSE, '\uFFFD')
}

function indexable(text: string): string {
  return replaceSnippetMarkers(text).slice(0, MAX_TEXT)
}

export function docOf(event: TranscriptEvent): DocDraft | null {
  const { seq, ts } = event
  if (event.carried === true) return null
  switch (event.kind) {
    case 'user':
      return event.origin === undefined && event.text !== '' ? { seq, ts, kind: 'user', anchor: `user:${event.id}`, text: indexable(event.text) } : null
    case 'assistant':
      return event.text === '' ? null : { seq, ts, kind: 'assistant', anchor: `assistant:${event.messageId}`, text: indexable(event.text) }
    case 'tool.start':
      return event.title === '' ? null : { seq, ts, kind: 'tool', anchor: `tool:${event.toolCallId}`, text: indexable(event.title) }
    default:
      return null
  }
}
