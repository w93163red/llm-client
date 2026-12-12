import type { SubagentEntry } from '../conversation/agent-work.ts'
import { Live } from './Live.tsx'
import { subagentElapsed } from './subagent-format.ts'

export function SubagentElapsed({ subagent, className }: { subagent: SubagentEntry; className?: string | undefined }) {
  return <Live running={subagent.state === 'running'} text={(now) => subagentElapsed(subagent, now)} className={className} />
}
