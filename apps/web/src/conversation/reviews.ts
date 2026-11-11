import type { ReviewLogEntry } from '../api/skill-review.ts'
import type { Block, TurnEnd } from './reducer.ts'

export const REVIEW_TURN_TEXT = 'Skill review (automatic)'

export interface ReviewBlock {
  readonly type: 'review'
  readonly entry: ReviewLogEntry
}

export type TimelineBlock = Block | ReviewBlock

export function withReviews(blocks: readonly Block[], turnEnds: readonly TurnEnd[], entries: readonly ReviewLogEntry[]): TimelineBlock[] {
  const sorted = [...entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const blocksBeforeEndOf = (entry: ReviewLogEntry): number => turnEnds.findLast((end) => Date.parse(end.at) <= Date.parse(entry.at))?.blocks ?? blocks.length
  const timeline: TimelineBlock[] = []
  blocks.forEach((block, index) => {
    for (const entry of sorted) if (blocksBeforeEndOf(entry) === index) timeline.push({ type: 'review', entry })
    timeline.push(block)
  })
  for (const entry of sorted) if (blocksBeforeEndOf(entry) >= blocks.length) timeline.push({ type: 'review', entry })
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
