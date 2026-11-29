import { ListChecks } from 'lucide-react'
import { currentTask, openTasks } from '../conversation/agent-work.ts'
import type { AgentWork } from '../conversation/agent-work.ts'
import styles from './AgentWorkStrip.module.css'

export interface AgentWorkStripProps {
  work: AgentWork
  onOpen: () => void
}

export function AgentWorkStrip({ work, onOpen }: AgentWorkStripProps) {
  const left = openTasks(work.tasks)
  if (left === 0) return null
  const current = currentTask(work.tasks)
  return (
    <button type="button" className={styles['strip']} data-testid="work-strip" title="Show in the Work tab" onClick={onOpen}>
      <ListChecks />
      <span className={styles['current']}>{current === null ? 'Plan' : `Current: ${current.content}`}</span>
      <span className={styles['counts']}>{`${String(left)} left`}</span>
    </button>
  )
}
