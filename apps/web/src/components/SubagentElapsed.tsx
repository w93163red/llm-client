import type { SubagentEntry } from '../conversation/agent-work.ts'
import { useClock } from '../state/clock.ts'
import { subagentElapsed } from './subagent-format.ts'

function RunningElapsed({ subagent, className }: { subagent: SubagentEntry; className: string | undefined }) {
  const now = useClock()
  return <span className={className}>{subagentElapsed(subagent, now)}</span>
}

export function SubagentElapsed({ subagent, className }: { subagent: SubagentEntry; className?: string | undefined }) {
  if (subagent.state === 'running') return <RunningElapsed subagent={subagent} className={className} />
  const text = subagentElapsed(subagent, 0)
  return text === '' ? null : <span className={className}>{text}</span>
}
