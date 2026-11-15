import type { SessionView } from '@mishu/protocol'
import { formatCompact, secondsBetween } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { activeGroup, activeSessions, activeSubtitle } from '../sessions/active.ts'
import type { ActiveGroup } from '../sessions/active.ts'
import { dotKind } from '../sessions/dots.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { AgentTile } from './AgentTile.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './ActiveList.module.css'

const TITLES: Record<ActiveGroup, string> = {
  'needs-you': 'Waiting for approval',
  running: 'Running',
  unseen: 'Finished, not opened yet',
}

function statusText(session: SessionView, group: ActiveGroup, now: number): { text: string; tone: 'warn' | 'err' | null } {
  if (group === 'needs-you') return { text: 'needs you', tone: 'warn' }
  if (group === 'running') {
    return { text: session.runningSince === undefined ? '' : formatCompact(secondsBetween(session.runningSince, now)), tone: null }
  }
  return session.status === 'failed' ? { text: 'failed', tone: 'err' } : { text: 'done', tone: null }
}

export interface ActiveListProps {
  sessions: readonly SessionView[]
  selectedId: string | null
  now: number
  onSelect: (id: string) => void
}

export function ActiveList({ sessions, selectedId, now, onSelect }: ActiveListProps) {
  const active = activeSessions(sessions)
  const { onSession } = useSurfaceMenus()
  return (
    <section className={styles['section']} aria-label="Active" data-testid="active-list">
      <div className={styles['head']}>
        Active<span className={styles['count']}>{active.length}</span>
      </div>
      <div className={cx(styles['list'], 'scroll')}>
        {active.length === 0 && <div className={styles['empty']}>Nothing is running or waiting for you.</div>}
        {active.map((session) => {
          const group = activeGroup(session)
          if (group === null) return null
          const status = statusText(session, group, now)
          return (
            <button
              key={session.id}
              type="button"
              title={TITLES[group]}
              className={cx(styles['row'], group === 'needs-you' && styles['needs'], group === 'unseen' && styles['unseen'], session.id === selectedId && styles['selected'])}
              data-testid="active-row"
              data-session-id={session.id}
              data-group={group}
              onClick={() => { onSelect(session.id) }}
              onContextMenu={(event) => { onSession(event, session) }}
            >
              <StateDot kind={dotKind(session)} />
              <span className={styles['l1']}>{session.title}</span>
              <span className={cx(styles['status'], status.tone === 'warn' && styles['warn'], status.tone === 'err' && styles['err'])}>{status.text}</span>
              <span className={styles['l2']}>
                <AgentTile agent={session.agent} size="sm" />
                {activeSubtitle(session, sessions)}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
