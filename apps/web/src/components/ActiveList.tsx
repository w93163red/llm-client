import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { formatCompact, secondsBetween } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { activeEntries, activeGroup, activeSubtitle } from '../sessions/active.ts'
import type { ActiveGroup } from '../sessions/active.ts'
import { dotKind } from '../sessions/dots.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { useHeightPane } from '../state/usePane.ts'
import { AgentTile } from './AgentTile.tsx'
import { ResizeHandle } from './ResizeHandle.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './ActiveList.module.css'

const TITLES: Record<ActiveGroup, string> = {
  'needs-you': 'Waiting for approval',
  running: 'Running',
  unseen: 'Finished, not opened yet',
}

function statusText(session: SessionView, group: ActiveGroup, now: number): { text: string; tone: 'warn' | 'err' | null } {
  if (group === 'needs-you') return { text: session.waitingFor === undefined ? 'needs you' : `waiting, ${session.waitingFor}`, tone: 'warn' }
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

interface RowProps {
  session: SessionView
  group: ActiveGroup
  subtitle: string
  nested: boolean
  selected: boolean
  now: number
  onSelect: (id: string) => void
}

function Row({ session, group, subtitle, nested, selected, now, onSelect }: RowProps) {
  const { onSession } = useSurfaceMenus()
  const status = statusText(session, group, now)
  return (
    <button
      type="button"
      title={session.waitingFor === undefined ? TITLES[group] : `Waiting for you: ${session.waitingFor}`}
      className={cx(styles['row'], nested && styles['nested'], group === 'needs-you' && styles['needs'], group === 'unseen' && styles['unseen'], selected && styles['selected'])}
      data-testid="active-row"
      data-session-id={session.id}
      data-group={group}
      data-nested={nested ? 'true' : undefined}
      onClick={() => { onSelect(session.id) }}
      onContextMenu={(event) => { onSession(event, session) }}
    >
      <StateDot kind={dotKind(session)} />
      <span className={styles['l1']}>{session.title}</span>
      <span className={cx(styles['status'], status.tone === 'warn' && styles['warn'], status.tone === 'err' && styles['err'])}>{status.text}</span>
      <span className={styles['l2']} data-testid="active-row-detail">
        <AgentTile agent={session.agent} size="sm" />
        {subtitle}
      </span>
    </button>
  )
}

export function ActiveList({ sessions, selectedId, now, onSelect }: ActiveListProps) {
  const entries = activeEntries(sessions)
  const [unfolded, setUnfolded] = useState<Readonly<Record<string, boolean>>>({})
  const section = useRef<HTMLElement>(null)
  const pane = useHeightPane('active', section)
  return (
    <section ref={section} className={styles['section']} style={pane.height === 'auto' ? undefined : { height: pane.height, maxHeight: 'none' }} aria-label="Active" data-testid="active-list">
      <ResizeHandle {...pane.handle} label="Resize Active list" />
      <div className={styles['head']}>
        Active<span className={styles['count']}>{entries.length}</span>
      </div>
      <div className={cx(styles['list'], 'scroll')}>
        {entries.length === 0 && <div className={styles['empty']}>Nothing is running or waiting for you.</div>}
        {entries.map((entry) => {
          const { root } = entry
          const open = unfolded[root.id] ?? false
          const kids = open ? [...entry.shown, ...entry.folded] : entry.shown
          return (
            <div key={root.id} className={styles['entry']} data-testid="active-entry" data-root-id={root.id}>
              <Row
                session={root}
                group={activeGroup(root) ?? entry.group}
                subtitle={activeSubtitle(root, sessions, entry.descendants)}
                nested={false}
                selected={root.id === selectedId}
                now={now}
                onSelect={onSelect}
              />
              {kids.map((kid) => (
                <Row key={kid.id} session={kid} group={activeGroup(kid) ?? 'unseen'} subtitle={activeSubtitle(kid, sessions)} nested selected={kid.id === selectedId} now={now} onSelect={onSelect} />
              ))}
              {entry.folded.length > 0 && (
                <button
                  type="button"
                  className={styles['more']}
                  aria-expanded={open}
                  data-testid="active-folded"
                  onClick={() => { setUnfolded({ ...unfolded, [root.id]: !open }) }}
                >
                  {open ? <ChevronDown /> : <ChevronRight />}
                  {open ? 'Hide finished sessions' : `${String(entry.folded.length)} finished, not opened yet`}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
