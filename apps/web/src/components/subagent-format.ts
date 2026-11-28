import type { SubagentEntry, SubagentState } from '../conversation/agent-work.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import type { DotKind } from '../sessions/dots.ts'

export const SUBAGENT_DOT: Record<SubagentState, DotKind> = { running: 'ongoing', done: 'idle', failed: 'error', stopped: 'idle' }

export function subagentElapsed(subagent: SubagentEntry, now: number): string {
  if (subagent.state === 'running') return formatElapsed(secondsBetween(subagent.startedAt, now))
  return subagent.durationMs === null ? '' : formatElapsed(Math.round(subagent.durationMs / 1000))
}

export const stepsText = (steps: number): string => `${String(steps)} ${steps === 1 ? 'step' : 'steps'}`
