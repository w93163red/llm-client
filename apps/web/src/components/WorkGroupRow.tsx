import { Layers } from 'lucide-react'
import type { ReactNode } from 'react'
import { currentStep, workSummary } from '../conversation/work.ts'
import type { WorkGroup, WorkStatus } from '../conversation/work.ts'
import { Disclosure } from './Disclosure.tsx'

export interface WorkGroupRowProps {
  group: WorkGroup
  prefix?: string | undefined
  status: WorkStatus
  open: boolean
  onToggle: () => void
  children: ReactNode
}

export function WorkGroupRow({ group, prefix, status, open, onToggle, children }: WorkGroupRowProps) {
  const { waiting, failed, live } = status
  const tone = waiting ? 'stopped' : failed > 0 ? 'error' : live ? 'running' : undefined
  const note = waiting ? 'waiting for approval' : failed > 0 ? `${String(failed)} failed` : undefined
  return (
    <Disclosure
      testId={prefix === undefined ? 'work-group' : 'subagent-group'}
      status={live ? 'running' : 'done'}
      icon={Layers}
      title={live ? 'Working' : `${prefix === undefined ? '' : `${prefix}: `}${workSummary(group)}`}
      summary={waiting || !live ? note : currentStep(group)}
      open={open}
      onToggle={onToggle}
      tone={tone}
      expandable
    >
      {children}
    </Disclosure>
  )
}
