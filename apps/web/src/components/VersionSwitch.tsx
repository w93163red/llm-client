import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { VersionGroup } from '../sessions/branches.ts'
import styles from './VersionSwitch.module.css'

export function VersionSwitch({ group, onOpen }: { group: VersionGroup; onOpen: (id: string) => void }) {
  const { siblings, index } = group
  const previous = siblings[index - 1]
  const next = siblings[index + 1]
  return (
    <span className={styles['switch']} role="group" aria-label="Versions of this message" data-testid="version-switch">
      <button type="button" className={styles['arrow']} aria-label="Previous version" title="Previous version" disabled={previous === undefined} onClick={() => { if (previous !== undefined) onOpen(previous.id) }}>
        <ChevronLeft aria-hidden="true" />
      </button>
      <span className={styles['count']} data-testid="version-count">{`${String(index + 1)}/${String(siblings.length)}`}</span>
      <button type="button" className={styles['arrow']} aria-label="Next version" title="Next version" disabled={next === undefined} onClick={() => { if (next !== undefined) onOpen(next.id) }}>
        <ChevronRight aria-hidden="true" />
      </button>
    </span>
  )
}
