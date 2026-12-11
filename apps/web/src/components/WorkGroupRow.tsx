import { Layers } from 'lucide-react'
import type { ReactNode } from 'react'
import { currentStep, workSummary } from '../conversation/work.ts'
import type { WorkGroup, WorkStatus } from '../conversation/work.ts'
import { useOpenState } from '../state/disclosure.tsx'
import { Disclosure } from './Disclosure.tsx'

export interface WorkGroupRowProps {
  group: WorkGroup
  status: WorkStatus
  children: ReactNode
}

export function workKey(groupKey: string): string {
  return `work:${groupKey}`
}

export function WorkGroupRow({ group, status, children }: WorkGroupRowProps) {
  const [open, setOpen] = useOpenState(workKey(group.key), status.waiting)
  const { waiting, failed, live } = status
  const tone = waiting ? 'stopped' : failed > 0 ? 'error' : live ? 'running' : undefined
  const step = live ? currentStep(group) : ''
  const note = waiting ? 'waiting for approval' : failed > 0 ? `${String(failed)} failed` : undefined
  return (
    <Disclosure
      testId="work-group"
      status={live ? 'running' : 'done'}
      icon={Layers}
      title={step || workSummary(group)}
      summary={note}
      open={open}
      onToggle={() => { setOpen(!open) }}
      tone={tone}
      expandable
    >
      {children}
    </Disclosure>
  )
}
