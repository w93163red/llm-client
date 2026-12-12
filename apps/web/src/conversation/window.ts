import { groupHolding } from './work.ts'
import type { Segment } from './work.ts'

export const WINDOW_SEGMENTS = 40
export const LOAD_STEP = 40
const PAD_ABOVE_ANCHOR = 10

export function segmentIndexOf(segments: readonly Segment[], anchor: string): number {
  const holder = groupHolding(segments, anchor)
  if (holder !== null) return segments.findIndex((segment) => segment.kind === 'work' && segment.group.key === holder)
  return segments.findIndex((segment) => {
    if (segment.kind !== 'block') return false
    const { block } = segment
    if (block.type === 'user') return anchor === `user:${block.id}`
    if (block.type === 'assistant') return anchor === `assistant:${block.messageId}`
    return false
  })
}

/** First segment to mount: the last WINDOW_SEGMENTS, or earlier when a wanted anchor sits above them. */
export function windowStart(segments: readonly Segment[], wanted: readonly string[]): number {
  let start = Math.max(0, segments.length - WINDOW_SEGMENTS)
  for (const anchor of wanted) {
    const at = segmentIndexOf(segments, anchor)
    if (at >= 0) start = Math.min(start, Math.max(0, at - PAD_ABOVE_ANCHOR))
  }
  return start
}
