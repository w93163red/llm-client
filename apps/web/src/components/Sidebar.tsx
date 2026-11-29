import { Archive, ChevronRight, Ellipsis, Folder, FolderOpen, PanelLeftClose, Plus, Search, SquarePen } from 'lucide-react'
import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { SessionView } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { childrenByParent } from '../sessions/dots.ts'
import { groupByFolder } from '../sessions/folders.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import type { FolderGroup } from '../sessions/folders.ts'
import { ActiveList } from './ActiveList.tsx'
import { IconButton } from './IconButton.tsx'
import { SessionRow } from './SessionRow.tsx'
import styles from './Sidebar.module.css'

const VISIBLE_PER_FOLDER = 5
const FOLDERS_OPEN_BY_DEFAULT = 2

export interface SidebarProps {
  sessions: readonly SessionView[]
  error: string | null
  selectedId: string | null
  drafting: boolean
  now: number
  showChildren: boolean
  onNewSession: (cwd?: string) => void
  onSelect: (id: string) => void
  onOpenChildren: (parent: SessionView) => void
  onCollapse: () => void
  onDelete: (session: SessionView) => void
}

export function Sidebar({ sessions, error, selectedId, drafting, now, showChildren, onNewSession, onSelect, onOpenChildren, onCollapse, onDelete }: SidebarProps) {
  const { onFolder } = useSurfaceMenus()
  const [query, setQuery] = useState('')
  const [folderOpen, setFolderOpen] = useState<Readonly<Record<string, boolean>>>({})
  const [olderOpen, setOlderOpen] = useState<Readonly<Record<string, boolean>>>({})
  const [archivedOpen, setArchivedOpen] = useState(false)

  const needle = query.trim().toLowerCase()
  const visible = needle === '' ? sessions : sessions.filter((session) => session.title.toLowerCase().includes(needle))
  const { folders, archived } = groupByFolder(visible)
  const children = childrenByParent(sessions)
  const searching = needle !== ''
  const showUnscopedNewSession = !drafting && !sessions.some((session) => session.parent === undefined && session.archivedAt === null)

  const newSession = (event: MouseEvent<HTMLButtonElement>, cwd?: string) => {
    if (event.currentTarget.closest('[data-sidebar-overlay]') !== null) onCollapse()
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
      <div key={folder.cwd} className={styles['group']} data-testid="folder-group">
        <div className={styles['folderRow']} onContextMenu={(event) => { onFolder(event, folder.cwd, folder.name) }}>
          <button
            type="button"
            className={cx(styles['folder'], open ? styles['open'] : styles['collapsed'])}
            title={folder.cwd}
            aria-expanded={open}
            onClick={() => { setFolderOpen({ ...folderOpen, [folder.cwd]: !open }) }}
          >
            <span className={styles['lead']}>{open ? <FolderOpen /> : <Folder />}</span>
            <span className={styles['folderName']}>{folder.name}</span>
            {!open && <span className={styles['count']}>{folder.roots.length}</span>}
          </button>
          <button
            type="button"
            className={styles['folderNew']}
            aria-label={`New session in ${folder.name}`}
            title={`New session in ${folder.cwd}`}
            onClick={(event) => { newSession(event, folder.cwd) }}
          >
            <Plus aria-hidden="true" />
            New session
          </button>
          <button
            type="button"
            className={styles['folderMenu']}
            aria-label={`Folder actions for ${folder.name}`}
            title="Folder actions"
            aria-haspopup="menu"
            data-testid="folder-menu"
            onClick={(event) => { onFolder(event, folder.cwd, folder.name) }}
          >
            <Ellipsis />
          </button>
        </div>
        {open && head.map(row)}
        {open && !searching && older > 0 && (
          <button type="button" className={styles['older']} onClick={() => { setOlderOpen({ ...olderOpen, [folder.cwd]: !showOlder }) }}>
            <ChevronRight />
            {showOlder ? 'Show fewer' : `Older (${String(older)})`}
          </button>
        )}
      </div>
    )
  }

  return (
    <aside className={styles['sidebar']} aria-label="Sessions">
      <div className={cx('titlebar-drag', styles['top'])}>
        <IconButton icon={PanelLeftClose} label="Hide sidebar" onClick={onCollapse} />
      </div>
      <div className={styles['brand']}>
        <div className={styles['mark']}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M6.2 12.5 9.2 3.5" />
            <path d="M9.6 12.5l2.2-6.5" />
          </svg>
        </div>
        <span className={styles['brandName']}>Mishu</span>
      </div>
      <label className={styles['search']}>
        <Search />
        <input
          placeholder="Search sessions"
          aria-label="Search sessions"
          value={query}
          onChange={(event) => { setQuery(event.target.value) }}
        />
      </label>
      <div className={styles['section']}>
        Folders
      </div>
      {error !== null && <div className={styles['problem']} role="alert">{error}</div>}
      <div className={cx(styles['list'], 'scroll')} data-testid="session-list">
        {drafting && (
          <div className={styles['draft']} data-testid="draft-row">
            <SquarePen />
            New session
            <span className={styles['draftTag']}>draft</span>
          </div>
        )}
        {showUnscopedNewSession && (
          <div>
            <button type="button" className={styles['folderNew']} onClick={newSession}>
              <Plus aria-hidden="true" />
              New session
            </button>
          </div>
        )}
        {!drafting && folders.length === 0 && archived.length === 0 && <div className={styles['empty']}>{searching ? 'No sessions match.' : 'No sessions yet.'}</div>}
        {folders.map(folderBlock)}
        {archived.length > 0 && (
          <div className={styles['group']}>
            <button type="button" className={cx(styles['folder'], styles['collapsed'])} aria-expanded={archivedOpen || searching} onClick={() => { setArchivedOpen(!archivedOpen) }}>
              <span className={styles['lead']}><Archive /></span>
              Archived
              {!(archivedOpen || searching) && <span className={styles['count']}>{archived.length}</span>}
            </button>
            {(archivedOpen || searching) && archived.map(row)}
          </div>
        )}
      </div>
      <ActiveList sessions={sessions} selectedId={selectedId} now={now} onSelect={onSelect} />
    </aside>
  )
}
