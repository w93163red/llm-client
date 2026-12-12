import type { ImportedBlock } from '../conversation/reducer.ts'
import { formatAgo, secondsBetween } from '../lib/format.ts'
import { useClock } from '../state/clock.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import styles from './ImportedMarker.module.css'

export const IMPORTED_FILES_NOTE = 'Files changed before this point cannot be restored. You can still rewind the conversation to any earlier message.'

export function importedSentence(block: ImportedBlock, now: number): string {
  const earlier = `${String(block.messages)} earlier ${block.messages === 1 ? 'turn' : 'turns'}`
  const lead = `Imported from ${AGENT_NAMES[block.agent]}: ${earlier}`
  return block.lastActivity === undefined ? `${lead}.` : `${lead}, last active ${formatAgo(secondsBetween(block.lastActivity, now))}.`
}

export function ImportedMarker({ block }: { block: ImportedBlock }) {
  const now = useClock(60_000)
  return (
    <div className={styles['marker']} data-testid="imported-marker">
      <div className={styles['rule']}>
        <span title={block.lastActivity === undefined ? undefined : new Date(block.lastActivity).toLocaleString()} data-testid="imported-summary">{importedSentence(block, now)}</span>
      </div>
      <div className={styles['line']} data-testid="imported-files-note">{IMPORTED_FILES_NOTE}</div>
    </div>
  )
}
