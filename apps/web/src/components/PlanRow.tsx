import { ListChecks } from 'lucide-react'
import type { PlanBlock } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import { useOpenState } from '../state/disclosure.tsx'
import { Disclosure } from './Disclosure.tsx'
import { MathText } from './MathText.tsx'
import styles from './ToolRow.module.css'

export function PlanRow({ plan }: { plan: PlanBlock }) {
  const [open, setOpen] = useOpenState(`plan:${String(plan.turn)}`, false)
  const done = plan.entries.filter((entry) => entry.status === 'completed').length
  return (
    <Disclosure
      testId="plan-row"
      icon={ListChecks}
      title="Plan"
      summary={`${String(done)} of ${String(plan.entries.length)} done`}
      open={open}
      onToggle={() => { setOpen(!open) }}
      expandable
    >
      <ul className={cx(styles['plan'], 'math-scope')}>
        {plan.entries.map((entry) => (
          <li key={entry.content} data-status={entry.status}>
            {entry.status === 'completed' ? '✓' : entry.status === 'in_progress' ? '•' : '○'} <MathText text={entry.content} inline />
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}
