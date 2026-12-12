import { Archive, ChevronRight, Ellipsis, Folder, FolderOpen, PanelLeftClose, Plus, Search, SquarePen } from 'lucide-react'
import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { SessionView } from '@mishu/protocol'
import { cn } from '../lib/utils.ts'
import { childrenByParent } from '../sessions/dots.ts'
import { groupByFolder } from '../sessions/folders.ts'
import { useClock } from '../state/clock.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import type { FolderGroup } from '../sessions/folders.ts'
import { ActiveList } from './ActiveList.tsx'
import { IconButton } from './IconButton.tsx'
import { SessionRow } from './SessionRow.tsx'
import { Alert } from './ui/alert.tsx'
import { Button } from './ui/button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
import { InputGroup, InputGroupAddon, InputGroupInput } from './ui/input-group.tsx'

const VISIBLE_PER_FOLDER = 5
const FOLDERS_OPEN_BY_DEFAULT = 2
const BENEATH_LIGHTS = '[:root[data-shell=macos]:not([data-fullscreen])_&]:pl-[calc(var(--lights-w)-var(--rail-w))]'
const FOLDER_ROW = 'flex items-center rounded-(--r-md) hover:bg-sidebar-accent focus-within:bg-sidebar-accent'
const FOLDER_TRIGGER = 'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-(--r-md) px-2 text-left text-sm text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--business)'
const LEAD = 'grid size-4 flex-none place-items-center text-muted-foreground [&_svg]:size-4'
const COUNT = 'ml-auto text-[11px] text-(--label-caption) tabular-nums'

export interface SidebarProps {
  sessions: readonly SessionView[]
  error: string | null
  selectedId: string | null
  drafting: boolean
  showChildren: boolean
  onNewSession: (cwd?: string) => void
  onSelect: (id: string) => void
  onOpenChildren: (parent: SessionView) => void
  onCollapse: () => void
  onDismissOverlay: () => void
  onDelete: (session: SessionView) => void
}

export function Sidebar({ sessions, error, selectedId, drafting, showChildren, onNewSession, onSelect, onOpenChildren, onCollapse, onDismissOverlay, onDelete }: SidebarProps) {
  const { onFolder } = useSurfaceMenus()
  const now = useClock()
  const [query, setQuery] = useState('')
  const [folderOpen, setFolderOpen] = useState<Readonly<Record<string, boolean>>>({})
  const [olderOpen, setOlderOpen] = useState<Readonly<Record<string, boolean>>>({})
  const [archivedOpen, setArchivedOpen] = useState(false)

  const needle = query.trim().toLowerCase()
  const visible = needle === '' ? sessions : sessions.filter((session) => session.title.toLowerCase().includes(needle))
  const { folders, archived } = groupByFolder(visible)
  const children = childrenByParent(sessions)
  const searching = needle !== ''

  const newSession = (event: MouseEvent<HTMLButtonElement>, cwd?: string) => {
    if (event.currentTarget.closest('[data-sidebar-overlay]') !== null) onDismissOverlay()
    onNewSession(cwd)
  }

  const row = (session: SessionView) => (
    <SessionRow
      key={session.id}
      session={session}
      selected={session.id === selectedId}
      subagents={showChildren ? (children.get(session.id) ?? []) : []}
      now={now}
      onSelect={onSelect}
      onOpenChildren={onOpenChildren}
      onDelete={onDelete}
    />
  )


  const folderBlock = (folder: FolderGroup, index: number) => {
    const open = searching || (folderOpen[folder.cwd] ?? index < FOLDERS_OPEN_BY_DEFAULT)
    const showOlder = searching || (olderOpen[folder.cwd] ?? false)
    const head = showOlder ? folder.roots : folder.roots.slice(0, VISIBLE_PER_FOLDER)
    const older = folder.roots.length - VISIBLE_PER_FOLDER
    return (
      <Collapsible
        key={folder.cwd}
        open={open}
        onOpenChange={(next) => { setFolderOpen({ ...folderOpen, [folder.cwd]: next }) }}
        className={cn('flex flex-col gap-0.5', index > 0 && 'mt-1.5')}
        data-testid="folder-group"
      >
        <div className={cn('group/folder', FOLDER_ROW)} onContextMenu={(event) => { onFolder(event, folder.cwd, folder.name) }}>
          <CollapsibleTrigger className={cn(FOLDER_TRIGGER, open && 'text-sidebar-foreground')} title={folder.cwd}>
            <span className={cn(LEAD, open && 'text-(--business)')}>{open ? <FolderOpen /> : <Folder />}</span>
            <span className="truncate">{folder.name}</span>
            {!open && <span className={COUNT}>{folder.roots.length}</span>}
          </CollapsibleTrigger>
          <IconButton
            icon={Plus}
            label={`New session in ${folder.name}`}
            title={`New session in ${folder.cwd}`}
            className="[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 group-focus-within/folder:pointer-events-auto group-focus-within/folder:opacity-100 group-hover/folder:pointer-events-auto group-hover/folder:opacity-100"
            size="sm"
            onClick={(event) => { newSession(event, folder.cwd) }}
          />
          <IconButton
            icon={Ellipsis}
            label={`Folder actions for ${folder.name}`}
            className="[@media(hover:hover)]:invisible group-focus-within/folder:visible group-hover/folder:visible"
            size="sm"
            aria-haspopup="menu"
            data-testid="folder-menu"
            onClick={(event) => { onFolder(event, folder.cwd, folder.name) }}
          />
        </div>
        <CollapsibleContent className="flex flex-col gap-0.5">
          {head.map(row)}
          {!searching && older > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-0.5 h-7 w-full justify-start gap-1.5 rounded-(--r-md) px-2 text-xs font-normal text-muted-foreground hover:bg-sidebar-accent [&_svg:not([class*=size-])]:size-3.5"
              onClick={() => { setOlderOpen({ ...olderOpen, [folder.cwd]: !showOlder }) }}
            >
              <ChevronRight />
              {showOlder ? 'Show fewer' : `Older (${String(older)})`}
            </Button>
          )}
        </CollapsibleContent>
      </Collapsible>
    )
  }

  const archivedShown = archivedOpen || searching
  return (
    <aside
      className="@container relative flex min-w-0 flex-col overflow-hidden border-r-[.5px] border-(--border-l3) bg-sidebar bg-[linear-gradient(180deg,var(--sidebar-wash-top)_0,transparent_34%,transparent_64%,var(--sidebar-wash-bottom)_100%)] bg-fixed text-sidebar-foreground"
      aria-label="Sessions"
    >
      <div className={cn('titlebar-drag absolute top-0 right-0 flex h-[52px] flex-none items-center justify-end px-2.5 [:root[data-shell]_&]:static', BENEATH_LIGHTS)}>
        <IconButton icon={PanelLeftClose} label="Hide sidebar" onClick={onCollapse} />
      </div>
      <div className="flex h-[52px] flex-none items-center gap-2 pr-12 pl-3.5 [:root[data-shell]_&]:h-9 [:root[data-shell]_&]:pr-3">
        <div className="grid size-[22px] flex-none place-items-center rounded-[7px] bg-(--ink) text-(--label-on-ink)">
          <svg className="size-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M6.2 12.5 9.2 3.5" />
            <path d="M9.6 12.5l2.2-6.5" />
          </svg>
        </div>
        <span className="text-[15px] leading-[22px] font-semibold tracking-[.01em]">Mishu</span>
      </div>
      <Button
        variant="ghost"
        className={cn('mx-3 mt-1.5 h-8 flex-none justify-start gap-2 rounded-(--r-md) px-2 text-sm font-normal whitespace-nowrap text-sidebar-foreground hover:bg-sidebar-accent', drafting && 'bg-(--active)')}
        aria-current={drafting ? 'page' : undefined}
        onClick={newSession}
      >
        <SquarePen className="size-4 flex-none text-(--business)" aria-hidden="true" />
        New session
      </Button>
      <div className="px-3 pt-1.5 pb-2.5">
        <InputGroup className="h-8 rounded-(--r-md) bg-(--field-fill)">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            className="text-sm md:text-sm"
            placeholder="Search sessions"
            aria-label="Search sessions"
            value={query}
            onChange={(event) => { setQuery(event.target.value) }}
          />
        </InputGroup>
      </div>
      <div className="flex h-8 items-center pr-2 pl-4 text-[13px] text-muted-foreground">
        Folders
      </div>
      {error !== null && (
        <div className="px-3 pb-2">
          <Alert variant="destructive" className="rounded-(--r-md) border-0 bg-(--error-tertiary) px-2.5 py-2 text-xs leading-[17px]">{error}</Alert>
        </div>
      )}
      <div className="scroll flex min-h-0 flex-1 flex-col gap-0.5 px-2 pb-2" data-testid="session-list">
        {!drafting && folders.length === 0 && archived.length === 0 && <div className="px-3 py-2 text-[13px] text-muted-foreground">{searching ? 'No sessions match.' : 'No sessions yet.'}</div>}
        {folders.map(folderBlock)}
        {archived.length > 0 && (
          <Collapsible open={archivedShown} onOpenChange={setArchivedOpen} className={cn('flex flex-col gap-0.5', folders.length > 0 && 'mt-1.5')}>
            <div className={FOLDER_ROW}>
              <CollapsibleTrigger className={FOLDER_TRIGGER}>
                <span className={LEAD}><Archive /></span>
                Archived
                {!archivedShown && <span className={COUNT}>{archived.length}</span>}
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className="flex flex-col gap-0.5">{archived.map(row)}</CollapsibleContent>
          </Collapsible>
        )}
      </div>
      <ActiveList sessions={sessions} selectedId={selectedId} now={now} onSelect={onSelect} />
    </aside>
  )
}
