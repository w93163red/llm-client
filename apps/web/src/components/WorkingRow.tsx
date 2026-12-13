import { LoaderCircle } from 'lucide-react'
import type { AgentId } from '@mishu/protocol'
import { useClock } from '../state/clock.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { traceIcon, TraceLine, TraceTitle } from './ui/trace.tsx'

export interface WorkingRowProps {
  agent: AgentId
  since: string
  shellsInBackground: number
  onOpenShells: () => void
}

export function WorkingRow({ agent, since, shellsInBackground, onOpenShells }: WorkingRowProps) {
  const now = useClock()
  return (
    <TraceLine status="running" className="mt-1 h-7 w-full text-xs" data-testid="working-row">
      <LoaderCircle data-slot="trace-icon" className={traceIcon('animate-spin motion-reduce:animate-none')} aria-hidden />
      <TraceTitle>{`${AGENT_NAMES[agent]} is working, ${formatElapsed(secondsBetween(since, now))}`}</TraceTitle>
      {shellsInBackground > 0 && (
        <button type="button" className="flex-none text-xs text-muted-foreground/70 hover:text-muted-foreground hover:underline hover:underline-offset-2" title="Show shells in Work" onClick={onOpenShells}>
          {`${String(shellsInBackground)} ${shellsInBackground === 1 ? 'shell' : 'shells'} in background`}
        </button>
      )}
    </TraceLine>
  )
}
