import { Sparkle } from 'lucide-react'
import type { AgentId } from '@mishu/protocol'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import styles from './WorkingRow.module.css'

export interface WorkingRowProps {
  agent: AgentId
  since: string
  now: number
  shellsInBackground: number
  onOpenShells: () => void
}

export function WorkingRow({ agent, since, now, shellsInBackground, onOpenShells }: WorkingRowProps) {
  return (
    <div className={styles['working']} data-testid="working-row">
      <span className={styles['mark']}>
        <Sparkle />
      </span>
      <span className={styles['text']}>{`${AGENT_NAMES[agent]} is working, ${formatElapsed(secondsBetween(since, now))}`}</span>
      {shellsInBackground > 0 && (
        <button type="button" className={styles['bg']} title="Show in the Shells tab" onClick={onOpenShells}>
          {`${String(shellsInBackground)} ${shellsInBackground === 1 ? 'shell' : 'shells'} in background`}
        </button>
      )}
    </div>
  )
}
