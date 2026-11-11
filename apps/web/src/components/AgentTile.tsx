import type { AgentId } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { AGENT_LETTERS, AGENT_NAMES } from '../sessions/agents.ts'
import styles from './AgentTile.module.css'

export function AgentTile({ agent, size = 'md', className }: { agent: AgentId; size?: 'sm' | 'md'; className?: string }) {
  return (
    <span className={cx(styles['tile'], size === 'sm' && styles['sm'], className)} role="img" aria-label={AGENT_NAMES[agent]}>
      {AGENT_LETTERS[agent]}
    </span>
  )
}
