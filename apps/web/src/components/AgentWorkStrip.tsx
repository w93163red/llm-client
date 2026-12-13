import { ListChecks } from 'lucide-react'
import { currentTask, openTasks } from '../conversation/agent-work.ts'
import type { AgentWork } from '../conversation/agent-work.ts'
import { Badge } from './ui/badge.tsx'
import { Trace, TraceDescription, traceIcon, TraceLine, TraceTitle } from './ui/trace.tsx'

export interface AgentWorkStripProps {
  work: AgentWork
  onOpen: () => void
}

export function AgentWorkStrip({ work, onOpen }: AgentWorkStripProps) {
  const left = openTasks(work.tasks)
  if (left === 0) return null
  const current = currentTask(work.tasks)
  return (
    <Trace className="mb-1">
      <button type="button" className="min-w-0 max-w-full" data-testid="work-strip" title="Show in the Work tab" onClick={onOpen}>
        <TraceLine className="w-full text-xs">
          <ListChecks data-slot="trace-icon" className={traceIcon()} />
          <TraceTitle>{current === null ? 'Plan' : `Current: ${current.content}`}</TraceTitle>
          <TraceDescription>
            <Badge variant="secondary" className="h-5 text-[11px]">{`${String(left)} left`}</Badge>
          </TraceDescription>
        </TraceLine>
      </button>
    </Trace>
  )
}
