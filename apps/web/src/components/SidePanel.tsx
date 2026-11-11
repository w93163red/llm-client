import { Wrench, X } from 'lucide-react'
import type { Api } from '../api/client.ts'
import type { SessionSummary, SlotContribution } from '../api/types.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import { useConversation } from '../state/useConversation.ts'
import { AgentTile } from './AgentTile.tsx'
import { IconButton } from './IconButton.tsx'
import { PANEL_VIEWS } from './PanelViews.tsx'
import type { PanelContext } from './PanelViews.tsx'
import { slotKey } from './slots.tsx'
import { Transcript } from './Transcript.tsx'
import styles from './SidePanel.module.css'

export const SUBAGENT_PREFIX = 'subagent:'

export interface SidePanelProps {
  api: Api
  tabs: readonly SlotContribution[]
  subagents: readonly SessionSummary[]
  activeTab: string
  conversation: ConversationState
  agent: PanelContext['agent']
  now: number
  onSelectTab: (key: string) => void
  onCloseSubagent: (sessionId: string) => void
  onClose: () => void
}

function labelOf(entry: SlotContribution): string {
  const payload = entry.payload
  if (typeof payload === 'object' && payload !== null && 'label' in payload && typeof payload.label === 'string') return payload.label
  return entry.id
}

function SubagentView({ api, session, now }: { api: Api; session: SessionSummary; now: number }) {
  const state = useConversation(api, session.id)
  return <Transcript state={state} agent={session.agent} now={now} onOpenShells={() => undefined} />
}

export function SidePanel({ api, tabs, subagents, activeTab, conversation, agent, now, onSelectTab, onCloseSubagent, onClose }: SidePanelProps) {
  const context: PanelContext = { blocks: conversation.blocks, agent, now }
  const activeSubagent = activeTab.startsWith(SUBAGENT_PREFIX) ? subagents.find((s) => s.id === activeTab.slice(SUBAGENT_PREFIX.length)) : undefined
  const activeEntry = tabs.find((entry) => slotKey(entry) === activeTab)
  const ActiveView = activeEntry === undefined ? undefined : PANEL_VIEWS[slotKey(activeEntry)]?.View

  return (
    <aside className={styles['panel']} aria-label="Side panel" data-testid="side-panel">
      <div className={styles['strip']}>
        <div className={styles['tabs']} role="tablist">
          {tabs.map((entry) => {
            const key = slotKey(entry)
            const view = PANEL_VIEWS[key]
            const Icon = view?.icon ?? Wrench
            const count = view?.count(context) ?? null
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={key === activeTab}
                data-testid={`panel-tab-${entry.id}`}
                className={cx(styles['tab'], key === activeTab && styles['active'])}
                onClick={() => { onSelectTab(key) }}
              >
                <Icon />
                {labelOf(entry)}
                {count !== null && count > 0 && <span className={styles['count']}>{count}</span>}
              </button>
            )
          })}
          {subagents.map((session) => {
            const key = `${SUBAGENT_PREFIX}${session.id}`
            return (
              <span key={key} className={cx(styles['tab'], styles['sub'], key === activeTab && styles['active'])} data-testid="panel-tab-subagent">
                <button type="button" role="tab" aria-selected={key === activeTab} className={styles['subMain']} title={`Subagent transcript: ${session.title}`} onClick={() => { onSelectTab(key) }}>
                  <AgentTile agent={session.agent} size="sm" />
                  <span className={styles['ellipsis']}>{session.title}</span>
                </button>
                <button type="button" className={styles['subClose']} aria-label={`Close ${session.title}`} onClick={() => { onCloseSubagent(session.id) }}>
                  <X />
                </button>
              </span>
            )
          })}
        </div>
        <span className={styles['spacer']} />
        <IconButton icon={X} label="Close side panel" onClick={onClose} />
      </div>
      <div className={cx(styles['content'], 'scroll')}>
        {activeSubagent !== undefined && <SubagentView key={activeSubagent.id} api={api} session={activeSubagent} now={now} />}
        {activeSubagent === undefined && ActiveView !== undefined && <ActiveView {...context} />}
        {activeSubagent === undefined && ActiveView === undefined && <div className={styles['empty']}>This tab has no view yet.</div>}
      </div>
    </aside>
  )
}
