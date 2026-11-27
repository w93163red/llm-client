import { ListChecks } from 'lucide-react'
import { currentTask, openTasks, runningSubagents } from '../conversation/agent-work.ts'
import type { AgentWork } from '../conversation/agent-work.ts'
import styles from './AgentWorkStrip.module.css'

export interface AgentWorkStripProps {
  work: AgentWork
  onOpen: () => void
}

export function AgentWorkStrip({ work, onOpen }: AgentWorkStripProps) {
  const left = openTasks(work.tasks)
  const running = runningSubagents(work.subagents)
  if (left === 0 && running === 0) return null
  const current = currentTask(work.tasks)
  const parts = [
    left > 0 ? `${String(left)} left` : '',
    running > 0 ? `${String(running)} ${running === 1 ? 'subagent' : 'subagents'} running` : '',
  ].filter((part) => part !== '')
  return (
    <button type="button" className={styles['strip']} data-testid="work-strip" title="Show in the Work tab" onClick={onOpen}>
      <ListChecks />
      <span className={styles['current']}>{current === null ? (work.tasks === null ? 'Subagents' : 'Plan') : `Current: ${current.content}`}</span>
      <span className={styles['counts']}>{parts.join(', ')}</span>
    </button>
  )
}
