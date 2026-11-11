import { ChevronDown, GitCompare, PanelLeftOpen, PanelRightClose, PanelRightOpen, SquarePen } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { basename } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import { IconButton } from './IconButton.tsx'
import styles from './MainHeader.module.css'

export interface MainHeaderProps {
  session: SessionView | null
  drafting: boolean
  title: string | null
  sidebarOpen: boolean
  panelOpen: boolean
  onNewSession: () => void
  onShowSidebar: () => void
  onTogglePanel: () => void
  onOpenReview: () => void
}

function appModeLabel(mode: string): string {
  return mode.charAt(0).toUpperCase() + mode.slice(1)
}

export function MainHeader({ session, drafting, title, sidebarOpen, panelOpen, onNewSession, onShowSidebar, onTogglePanel, onOpenReview }: MainHeaderProps) {
  return (
    <header className={styles['header']}>
      {!sidebarOpen && <IconButton icon={PanelLeftOpen} label="Show sidebar" onClick={onShowSidebar} />}
      <IconButton icon={SquarePen} label="New session" active={drafting} onClick={onNewSession} />
      {drafting && (
        <div className={styles['crumbs']}>
          <span className={styles['current']}>New session</span>
        </div>
      )}
      {session !== null && (
        <>
          <div className={styles['crumbs']}>
            <span className={styles['crumb']} title={session.cwd}>{basename(session.cwd)}</span>
            <span className={styles['sep']}>/</span>
            <span className={styles['current']} data-testid="session-title">{title ?? session.title}</span>
          </div>
          <ChevronDown className={styles['chev']} />
          <span className={styles['tag']}>{appModeLabel(session.appMode)}</span>
          <span className={styles['agent']} title="Agent for this session" data-testid="agent-chip">
            <AgentTile agent={session.agent} />
            {AGENT_NAMES[session.agent]}
          </span>
        </>
      )}
      <span className={styles['spacer']} />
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
