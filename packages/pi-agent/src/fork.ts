import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import { PiForkPointMissing } from './pi.ts'
import type { PiForkPoint } from './pi.ts'

const roleOf = (entry: SessionEntry): string | undefined => (entry.type === 'message' ? entry.message.role : undefined)

// The cut is the end of the turn that holds the message, so the turn's tool calls keep their results.
export function forkLeaf(branch: readonly SessionEntry[], point: PiForkPoint): string {
  let ordinal = -1
  const at = branch.findIndex((entry) => {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') return false
    ordinal += 1
    if (ordinal !== point.ordinal) return false
    return entry.message.content[point.index]?.type === (point.thought ? 'thinking' : 'text')
  })
  if (at < 0) throw new PiForkPointMissing()
  const next = branch.findIndex((entry, i) => i > at && roleOf(entry) === 'user')
  const last = branch[next < 0 ? branch.length - 1 : next - 1]
  if (last === undefined) throw new PiForkPointMissing()
  return last.id
}
