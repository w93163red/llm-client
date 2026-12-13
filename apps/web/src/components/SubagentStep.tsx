import { ChevronRight, Workflow } from 'lucide-react'
import type { SubagentEntry } from '../conversation/agent-work.ts'
import { cn } from '../lib/utils.ts'
import { SubagentElapsed } from './SubagentElapsed.tsx'
import { StateDot } from './StateDot.tsx'
import { stepsText, SUBAGENT_DOT } from './subagent-format.ts'
import { Badge } from './ui/badge.tsx'
import { TraceDescription, traceIcon, TraceLine, TraceTitle } from './ui/trace.tsx'

export interface SubagentStepProps {
  readonly subagent: SubagentEntry
  readonly onOpen: (id: string) => void
}

export function SubagentStep({ subagent, onOpen }: SubagentStepProps) {
  const title = [subagent.label, subagent.description].filter((part) => part !== '').join(': ')
  return (
    <button
      type="button"
      className="group/subagent flex min-h-7 w-full min-w-0 flex-wrap items-center gap-2 rounded-lg py-0.5 pr-2 pl-1 text-left text-[13px] leading-5 text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
      data-testid="subagent-step"
      data-subagent-id={subagent.id}
      data-state={subagent.state}
      title={`Open the ${title} session`}
      onClick={() => { onOpen(subagent.id) }}
    >
      <TraceLine {...(subagent.state === 'running' ? { status: 'running' as const } : {})} className="min-w-0 flex-1 basis-32">
        <Workflow data-slot="trace-icon" className={traceIcon()} aria-hidden />
        <Badge variant="secondary" className="max-w-full min-w-0 flex-none justify-start truncate text-[11px]">{subagent.label}</Badge>
        {subagent.description !== '' && <TraceTitle>{subagent.description}</TraceTitle>}
      </TraceLine>
      <TraceDescription className={cn('ml-auto flex items-center gap-1.5 text-xs whitespace-nowrap', subagent.state === 'failed' && 'text-destructive', subagent.state === 'stopped' && 'text-(--warn-label)')}>
        <StateDot kind={SUBAGENT_DOT[subagent.state]} />
        <span data-testid="subagent-step-state">{subagent.state}</span>
        {subagent.steps > 0 && <span>{stepsText(subagent.steps)}</span>}
        <SubagentElapsed subagent={subagent} className="tabular-nums" />
      </TraceDescription>
      <ChevronRight className="size-3.5 flex-none text-muted-foreground/60 group-hover/subagent:text-muted-foreground" aria-hidden />
    </button>
  )
}
