import type { ReviewLogEntry } from '../api/skill-review.ts'
import type { Item, ItemTurnEnd } from './items.ts'

export interface ReviewItem {
  readonly type: 'review'
  readonly entry: ReviewLogEntry
}

export type TimelineItem = Item | ReviewItem

export function withReviews(items: readonly Item[], turnEnds: readonly ItemTurnEnd[], entries: readonly ReviewLogEntry[]): TimelineItem[] {
  const sorted = [...entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const itemsBeforeEndOf = (entry: ReviewLogEntry): number => turnEnds.findLast((end) => Date.parse(end.at) <= Date.parse(entry.at))?.blocks ?? items.length
  const timeline: TimelineItem[] = []
  items.forEach((item, index) => {
    for (const entry of sorted) if (itemsBeforeEndOf(entry) === index) timeline.push({ type: 'review', entry })
    timeline.push(item)
  })
  for (const entry of sorted) if (itemsBeforeEndOf(entry) >= items.length) timeline.push({ type: 'review', entry })
  return timeline
}

export interface ReviewLine {
  readonly prefix: string
  readonly skills: readonly string[]
}

export function reviewLine(entry: ReviewLogEntry): ReviewLine {
  const names = entry.outcome.skills.join(', ')
  if (names !== '' && entry.line.endsWith(names)) return { prefix: entry.line.slice(0, -names.length), skills: entry.outcome.skills }
  return { prefix: entry.line, skills: [] }
}
