import { GitBranch, Workflow } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { formatCompact, secondsBetween } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { dotKind } from '../sessions/dots.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { AgentTile } from './AgentTile.tsx'
import { DeleteSessionButton } from './DeleteSessionButton.tsx'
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
  onDelete: (session: SessionView) => void
}

export function SessionRow({ session, selected, subagents, now, onSelect, onOpenChildren, onDelete }: SessionRowProps) {
  const { onSession } = useSurfaceMenus()
  return (
    <div className={cx(styles['row'], selected && styles['selected'], session.waitingFor !== undefined && styles['isWaiting'])} data-testid="session-row" data-session-id={session.id} onContextMenu={(event) => { onSession(event, session) }}>
      <button
        type="button"
        className={styles['main']}
        aria-current={selected ? 'true' : undefined}
        onClick={() => { onSelect(session.id) }}
      >
        <StateDot kind={dotKind(session)} />
        <AgentTile agent={session.agent} />
        <span className={styles['title']} data-testid="session-row-title">{session.title}</span>
        {session.branch !== undefined && <GitBranch className={styles['branchMark']} aria-label="A branch of another session" data-testid="branch-mark" />}
      </button>
      {subagents.length > 0 && (
        <button
          type="button"
          className={styles['kids']}
          title={childSummary(subagents)}
          aria-label={`Show ${String(subagents.length)} delegated tasks of ${session.title}`}
          data-testid="child-chip"
          onClick={() => { onOpenChildren(session) }}
        >
          <Workflow />
          {subagents.length}
        </button>
      )}
      {session.waitingFor === undefined ? (
        <span className={styles['time']}>{formatCompact(secondsBetween(session.updatedAt, now))}</span>
      ) : (
        <span className={styles['waiting']} title={`Waiting for you: ${session.waitingFor}`} data-testid="session-waiting">{session.waitingFor}</span>
      )}
      <DeleteSessionButton session={session} onDelete={onDelete} className={styles['delete']} />
    </div>
  )
}
