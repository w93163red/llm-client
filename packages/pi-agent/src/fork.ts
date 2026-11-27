import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import { PiForkPointMissing } from './pi.ts'
import type { PiForkPoint } from './pi.ts'

const roleOf = (entry: SessionEntry): string | undefined => (entry.type === 'message' ? entry.message.role : undefined)

export function forkLeaf(branch: readonly SessionEntry[], point: PiForkPoint): string {
  let ordinal = -1
  const at = branch.findIndex((entry) => {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') return false
    ordinal += 1
    if (ordinal !== point.ordinal) return false
    return entry.message.content[point.index]?.type === (point.thought ? 'thinking' : 'text')
  })
  if (at < 0) throw new PiForkPointMissing()
  const nextUserTurn = branch.findIndex((entry, i) => i > at && roleOf(entry) === 'user')
  const endOfTurn = branch[nextUserTurn < 0 ? branch.length - 1 : nextUserTurn - 1]
  if (endOfTurn === undefined) throw new PiForkPointMissing()
  return endOfTurn.id
}
