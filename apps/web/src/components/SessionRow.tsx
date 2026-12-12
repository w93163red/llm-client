import { GitBranch, Workflow } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { formatCompact, secondsBetween } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { dotKind } from '../sessions/dots.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { AgentTile } from './AgentTile.tsx'
import { DeleteSessionButton } from './DeleteSessionButton.tsx'
import { StateDot } from './StateDot.tsx'
import { Badge } from './ui/badge.tsx'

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
  const { waitingFor } = session
  return (
    <div
      className="group/row flex h-8 min-w-0 items-center gap-2 rounded-(--r-md) pr-2 text-sm leading-5 text-sidebar-foreground hover:bg-sidebar-accent data-[selected]:bg-(--active)"
      data-testid="session-row"
      data-session-id={session.id}
      data-selected={selected ? '' : undefined}
      onContextMenu={(event) => { onSession(event, session) }}
    >
      <button
        type="button"
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-(--r-md) pl-3 text-left"
        aria-current={selected ? 'true' : undefined}
        onClick={() => { onSelect(session.id) }}
      >
        <StateDot kind={dotKind(session)} />
        <AgentTile agent={session.agent} />
        <span className="min-w-0 flex-1 truncate" data-testid="session-row-title">{session.title}</span>
        {session.branch !== undefined && <GitBranch className="ml-1 size-3 flex-none text-muted-foreground" aria-label="A branch of another session" data-testid="branch-mark" />}
      </button>
      {subagents.length > 0 && (
        <Badge
          variant="ghost"
          render={<button type="button" />}
          className="h-5 flex-none gap-[3px] rounded-md px-[5px] text-[11px] font-normal text-muted-foreground tabular-nums hover:text-foreground"
          title={childSummary(subagents)}
          aria-label={`Show ${String(subagents.length)} delegated tasks of ${session.title}`}
          data-testid="child-chip"
          onClick={() => { onOpenChildren(session) }}
        >
          <Workflow />
          {subagents.length}
        </Badge>
      )}
      {waitingFor !== undefined ? (
        <span className="flex-none text-[11px] leading-4 text-(--warn-label)" title={`Waiting for you: ${waitingFor}`} data-testid="session-waiting">{waitingFor}</span>
      ) : (
        <span className="flex-none text-[11px] leading-4 text-muted-foreground tabular-nums group-focus-within/row:hidden group-hover/row:hidden group-data-[selected]/row:hidden">{formatCompact(secondsBetween(session.updatedAt, now))}</span>
      )}
      <DeleteSessionButton
        session={session}
        onDelete={onDelete}
        className={cn('hidden', waitingFor === undefined && 'group-focus-within/row:inline-flex group-hover/row:inline-flex group-data-[selected]/row:inline-flex')}
      />
    </div>
  )
}
