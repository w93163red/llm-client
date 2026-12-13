import { useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { formatCompact, secondsBetween } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { activeEntries, activeGroup, activeSubtitle } from '../sessions/active.ts'
import type { ActiveGroup } from '../sessions/active.ts'
import { dotKind } from '../sessions/dots.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { useHeightPane } from '../state/usePane.ts'
import { AgentTile } from './AgentTile.tsx'
import { ResizeHandle } from './ResizeHandle.tsx'
import { StateDot } from './StateDot.tsx'
import { Badge } from './ui/badge.tsx'
import { Item, ItemActions, ItemContent, ItemFooter, ItemMedia } from './ui/item.tsx'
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
  const tone = status.tone === 'warn' ? 'text-(--warn-label)' : status.tone === 'err' ? 'text-destructive' : 'text-muted-foreground'
  const tint = 'bg-[color-mix(in_srgb,var(--warn)_9%,transparent)] hover:bg-[color-mix(in_srgb,var(--warn)_9%,transparent)]'
  return (
    <Item
      size="xs"
      render={<button type="button" />}
      title={session.waitingFor === undefined ? TITLES[group] : `Waiting for you: ${session.waitingFor}`}
      className={cn(
        'w-full gap-x-1.5 gap-y-0 rounded-(--r-md) border-0 py-[5px] pr-2 pl-2.5 text-left hover:bg-sidebar-accent',
        nested && 'ml-[18px] w-[calc(100%-18px)]',
        group === 'needs-you' && !selected && tint,
        selected && 'bg-(--active)',
      )}
      data-testid="active-row"
      data-session-id={session.id}
      data-group={group}
      data-nested={nested ? 'true' : undefined}
      onClick={() => { onSelect(session.id) }}
      onContextMenu={(event) => { onSession(event, session) }}
    >
      <ItemMedia className="w-4">
        <StateDot kind={dotKind(session)} />
      </ItemMedia>
      <ItemContent className="min-w-0 flex-1">
        <span className={cn('truncate text-[13px] leading-[18px] text-foreground', group === 'unseen' && 'font-medium')}>{session.title}</span>
      </ItemContent>
      <ItemActions className={cn('flex-none text-[11px] leading-4', tone)}>
        {status.text !== '' && <Badge variant={status.tone === 'err' ? 'destructive' : 'ghost'} className="h-4 px-0 text-[11px] font-normal text-inherit tabular-nums hover:bg-transparent">{status.text}</Badge>}
      </ItemActions>
      <ItemFooter className="min-w-0 justify-start gap-[5px] overflow-hidden pl-[22px] text-xs leading-4 whitespace-nowrap text-muted-foreground" data-testid="active-row-detail">
        <AgentTile agent={session.agent} size="sm" />
        {subtitle}
      </ItemFooter>
    </Item>
  )
}

export function ActiveList({ sessions, selectedId, now, onSelect }: ActiveListProps) {
  const entries = activeEntries(sessions)
  const [unfolded, setUnfolded] = useState<Readonly<Record<string, boolean>>>({})
  const section = useRef<HTMLElement>(null)
  const pane = useHeightPane('active', section)
  return (
    <section ref={section} className={cn(styles['section'], 'flex max-h-[300px] flex-none flex-col border-t-[.5px] border-(--border-l3) px-2 pt-0.5 pb-1')} style={pane.height === 'auto' ? undefined : { height: pane.height, maxHeight: 'none' }} aria-label="Active" data-testid="active-list">
      <ResizeHandle {...pane.handle} label="Resize Active list" />
      <div className="flex h-8 items-center gap-1.5 pl-2 text-[13px] text-muted-foreground">
        Active<span className="text-[11px] text-(--label-caption) tabular-nums">{entries.length}</span>
      </div>
      <div className="scroll flex flex-col gap-0.5 overflow-auto">
        {entries.length === 0 && <div className="px-2 pt-1.5 pb-2 text-xs text-muted-foreground">Nothing is running or waiting for you.</div>}
        {entries.map((entry) => {
          const { root } = entry
          const open = unfolded[root.id] ?? false
          const kids = open ? [...entry.shown, ...entry.folded] : entry.shown
          return (
            <div key={root.id} className="flex flex-col gap-0.5" data-testid="active-entry" data-root-id={root.id}>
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
                  className="ml-[18px] flex items-center gap-1 rounded-(--r-md) px-2 py-[3px] text-left text-xs leading-4 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground [&_svg]:size-3.5 [&_svg]:flex-none"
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
