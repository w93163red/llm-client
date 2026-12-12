import { LoaderCircle } from 'lucide-react'
import type { AgentId } from '@mishu/protocol'
import { useClock } from '../state/clock.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import styles from './WorkingRow.module.css'

export interface WorkingRowProps {
  agent: AgentId
  since: string
  shellsInBackground: number
  onOpenShells: () => void
}

export function WorkingRow({ agent, since, shellsInBackground, onOpenShells }: WorkingRowProps) {
  const now = useClock()
  return (
    <div className={styles['working']} data-testid="working-row">
      <LoaderCircle className={styles['mark']} aria-hidden />
      <span className={styles['text']}>{`${AGENT_NAMES[agent]} is working, ${formatElapsed(secondsBetween(since, now))}`}</span>
      {shellsInBackground > 0 && (
        <button type="button" className={styles['bg']} title="Show shells in Work" onClick={onOpenShells}>
          {`${String(shellsInBackground)} ${shellsInBackground === 1 ? 'shell' : 'shells'} in background`}
        </button>
      )}
    </div>
  )
}
