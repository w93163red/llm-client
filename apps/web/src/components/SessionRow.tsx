import { Workflow } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { formatCompact, secondsBetween } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { dotKind } from '../sessions/dots.ts'
import { AgentTile } from './AgentTile.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './Sidebar.module.css'

function childSummary(subagents: readonly SessionView[]): string {
  const count = (status: SessionView['status']) => subagents.filter((child) => child.status === status).length
  const running = count('running') + count('needs-permission')
  const failed = count('failed')
  const done = subagents.length - running - failed
  return `${String(subagents.length)} subagents: ${String(running)} running, ${String(done)} done, ${String(failed)} failed`
}

export interface SessionRowProps {
  session: SessionView
  selected: boolean
  subagents: readonly SessionView[]
  now: number
  onSelect: (id: string) => void
  onOpenChildren: (parent: SessionView) => void
}

export function SessionRow({ session, selected, subagents, now, onSelect, onOpenChildren }: SessionRowProps) {
  return (
    <div className={cx(styles['row'], selected && styles['selected'])} data-testid="session-row" data-session-id={session.id}>
      <button
        type="button"
        className={styles['main']}
        aria-current={selected ? 'true' : undefined}
        onClick={() => { onSelect(session.id) }}
      >
        <StateDot kind={dotKind(session)} />
        <AgentTile agent={session.agent} />
        <span className={styles['title']}>{session.title}</span>
      </button>
      {subagents.length > 0 && (
        <button
          type="button"
          className={styles['kids']}
          title={childSummary(subagents)}
          aria-label={`Open ${String(subagents.length)} subagent sessions of ${session.title}`}
          data-testid="child-chip"
          onClick={() => { onOpenChildren(session) }}
        >
          <Workflow />
          {subagents.length}
        </button>
      )}
      <span className={styles['time']}>{formatCompact(secondsBetween(session.updatedAt, now))}</span>
    </div>
  )
}
