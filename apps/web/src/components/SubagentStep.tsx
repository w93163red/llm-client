import { ChevronRight, Workflow } from 'lucide-react'
import type { SubagentEntry } from '../conversation/agent-work.ts'
import { SubagentElapsed } from './SubagentElapsed.tsx'
import { StateDot } from './StateDot.tsx'
import { stepsText, SUBAGENT_DOT } from './subagent-format.ts'
import styles from './SubagentStep.module.css'

export interface SubagentStepProps {
  readonly subagent: SubagentEntry
  readonly onOpen: (id: string) => void
}

export function SubagentStep({ subagent, onOpen }: SubagentStepProps) {
  const title = [subagent.label, subagent.description].filter((part) => part !== '').join(': ')
  return (
    <button
      type="button"
      className={styles['row']}
      data-testid="subagent-step"
      data-subagent-id={subagent.id}
      data-state={subagent.state}
      title={`Open the ${title} session`}
      onClick={() => { onOpen(subagent.id) }}
    >
      <Workflow className={styles['icon']} aria-hidden="true" />
      <span className={styles['label']}>{subagent.label}</span>
      {subagent.description !== '' && <span className={styles['description']}>{subagent.description}</span>}
      <span className={styles['meta']}>
        <StateDot kind={SUBAGENT_DOT[subagent.state]} />
        <span data-testid="subagent-step-state">{subagent.state}</span>
        {subagent.steps > 0 && <span>{stepsText(subagent.steps)}</span>}
        <SubagentElapsed subagent={subagent} className={styles['elapsed']} />
      </span>
      <ChevronRight className={styles['chev']} aria-hidden="true" />
    </button>
  )
}
