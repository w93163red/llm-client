import type { AgentId } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AGENT_MARK_VIEW_BOX, AGENT_MARKS } from '../sessions/agentMarks.ts'
import styles from './AgentTile.module.css'

const PIXELS = { sm: 13, md: 16 } as const

export function AgentTile({ agent, size = 'md', className }: { agent: AgentId; size?: 'sm' | 'md'; className?: string }) {
  return (
    <svg
      className={cx(styles['mark'], className)}
      style={{ width: PIXELS[size], height: PIXELS[size] }}
      viewBox={AGENT_MARK_VIEW_BOX}
      fill="currentColor"
      fillRule="evenodd"
      role="img"
      aria-label={AGENT_NAMES[agent]}
      data-agent={agent}
    >
      <path d={AGENT_MARKS[agent]} />
    </svg>
  )
}
