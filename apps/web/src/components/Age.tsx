import { formatCompact, secondsBetween } from '../lib/format.ts'
import { useClock } from '../state/clock.ts'

export function Age({ since }: { since: string }) {
  return formatCompact(secondsBetween(since, useClock()))
}
