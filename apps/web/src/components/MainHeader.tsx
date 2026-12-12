import { ChevronDown, GitCompare, PanelLeftOpen, PanelRightClose, PanelRightOpen, SquarePen } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { basename } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import { DeleteSessionButton } from './DeleteSessionButton.tsx'
import { IconButton } from './IconButton.tsx'
import styles from './MainHeader.module.css'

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
    <header className={cx('titlebar-drag', styles['header'], !sidebarOpen && styles['beneathLights'])}>
      {!sidebarOpen && <IconButton icon={PanelLeftOpen} label="Show sidebar" onClick={onShowSidebar} />}
      {!sidebarOpen && <IconButton icon={SquarePen} label="New session" active={drafting} onClick={() => { onNewSession() }} />}
      {drafting && (
        <div className={styles['crumbs']} data-testid="header-crumbs">
          <span className={styles['crumb']}>New session</span>
        </div>
      )}
      {session !== null && (
        <>
          <div className={styles['crumbs']} data-testid="header-crumbs">
            {parent === null ? (
              <span className={styles['crumb']} title={session.cwd}>{basename(session.cwd)}</span>
            ) : (
              <a className={styles['parent']} href={`#/sessions/${encodeURIComponent(parent.id)}`} title="Back to the parent session" data-testid="parent-link">
                <AgentTile agent={parent.agent} size="sm" />
                {`from ${parent.title}`}
              </a>
            )}
            <span className={styles['sep']}>/</span>
            <span className={styles['current']} data-testid="session-title">{title ?? session.title}</span>
          </div>
          <ChevronDown className={styles['chev']} />
          <span className={styles['tag']}>{appModeLabel(session.appMode)}</span>
          <span className={styles['agent']} title="Agent for this session" data-testid="agent-chip">
            <AgentTile agent={session.agent} />
            <span className={styles['agentName']}>{AGENT_NAMES[session.agent]}</span>
          </span>
        </>
      )}
      <span className={styles['spacer']} />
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
