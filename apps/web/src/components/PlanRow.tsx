import { ListChecks } from 'lucide-react'
import type { PlanItem } from '../conversation/items.ts'
import { useOpenState } from '../state/disclosure.tsx'
import { Disclosure } from './Disclosure.tsx'
import { MathText } from './MathText.tsx'

export function PlanRow({ plan }: { plan: PlanItem }) {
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
      <ul className="math-scope m-0 list-none p-0 text-[13px] leading-[22px] text-muted-foreground">
        {plan.entries.map((entry) => (
          <li key={entry.content} data-status={entry.status} className="data-[status=completed]:text-muted-foreground/70 data-[status=in_progress]:text-foreground">
            {entry.status === 'completed' ? '✓' : entry.status === 'in_progress' ? '•' : '○'} <MathText text={entry.content} inline />
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}
