import { ChevronDown, GitCompare, PanelLeftOpen, PanelRightClose, PanelRightOpen, SquarePen } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { basename } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import { DeleteSessionButton } from './DeleteSessionButton.tsx'
import { IconButton } from './IconButton.tsx'
import { Badge } from './ui/badge.tsx'

const BENEATH_LIGHTS = '[:root[data-shell=macos]:not([data-fullscreen])_&]:pl-[calc(var(--lights-w)-var(--rail-w))]'
const CRUMBS = 'flex min-w-20 flex-[0_1_auto] items-center overflow-hidden text-sm leading-5'

export interface MainHeaderProps {
  session: SessionView | null
  parent: SessionView | null
  drafting: boolean
  title: string | null
  sidebarOpen: boolean
  panelOpen: boolean
  onShowSidebar: () => void
  onNewSession: () => void
  onTogglePanel: () => void
  onOpenReview: () => void
  onDelete: (session: SessionView) => void
}

function appModeLabel(mode: string): string {
  return mode.charAt(0).toUpperCase() + mode.slice(1)
}

export function MainHeader({ session, parent, drafting, title, sidebarOpen, panelOpen, onShowSidebar, onNewSession, onTogglePanel, onOpenReview, onDelete }: MainHeaderProps) {
  return (
    <header className={cn('titlebar-drag @container flex h-[52px] flex-none items-center gap-2 border-b-[.5px] border-(--border-l3) pr-3 pl-4', !sidebarOpen && BENEATH_LIGHTS)}>
      {!sidebarOpen && <IconButton icon={PanelLeftOpen} label="Show sidebar" onClick={onShowSidebar} />}
      {!sidebarOpen && <IconButton icon={SquarePen} label="New session" active={drafting} onClick={() => { onNewSession() }} />}
      {drafting && (
        <div className={CRUMBS} data-testid="header-crumbs">
          <span className="min-w-0 flex-[0_3_auto] truncate rounded-(--r-md) px-2 py-1 whitespace-nowrap text-muted-foreground">New session</span>
        </div>
      )}
      {session !== null && (
        <>
          <div className={CRUMBS} data-testid="header-crumbs">
            {parent === null ? (
              <span className="min-w-0 flex-[0_3_auto] truncate rounded-(--r-md) px-2 py-1 whitespace-nowrap text-muted-foreground" title={session.cwd}>{basename(session.cwd)}</span>
            ) : (
              <a className="inline-flex max-w-65 items-center gap-1.5 truncate rounded-(--r-md) px-2 py-1 whitespace-nowrap text-muted-foreground no-underline hover:bg-accent hover:text-foreground" href={`#/sessions/${encodeURIComponent(parent.id)}`} title="Back to the parent session" data-testid="parent-link">
                <AgentTile agent={parent.agent} size="sm" />
                {`from ${parent.title}`}
              </a>
            )}
            <span className="flex-none px-px text-(--label-caption)">/</span>
            <span className="min-w-0 flex-[0_1_auto] truncate px-2 py-1 font-medium whitespace-nowrap text-foreground" data-testid="session-title">{title ?? session.title}</span>
          </div>
          <ChevronDown className="-ml-1.5 size-3.5 flex-none text-muted-foreground" />
          <Badge variant="secondary" className="flex-none [corner-shape:round] @max-[520px]:hidden">{appModeLabel(session.appMode)}</Badge>
          <Badge variant="outline" className="h-7 flex-none gap-1.5 px-2 text-[13px] font-normal text-muted-foreground [&>svg]:size-4!" title="Agent for this session" data-testid="agent-chip">
            <AgentTile agent={session.agent} />
            <span className="@max-[520px]:hidden">{AGENT_NAMES[session.agent]}</span>
          </Badge>
        </>
      )}
      <span className="flex-1" />
      {session !== null && <DeleteSessionButton session={session} onDelete={onDelete} />}
      <IconButton icon={GitCompare} label="Review changes" onClick={onOpenReview} />
      <IconButton
        icon={panelOpen ? PanelRightClose : PanelRightOpen}
        label={panelOpen ? 'Hide side panel' : 'Show side panel'}
        active={panelOpen}
        onClick={onTogglePanel}
      />
    </header>
  )
}
