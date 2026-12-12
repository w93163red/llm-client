import { Wrench, X } from 'lucide-react'
import { useMemo } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { useClock } from '../state/clock.ts'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import { NO_ARTIFACTS } from '../state/artifacts.tsx'
import type { ArtifactsState } from '../state/artifacts.tsx'
import { IconButton } from './IconButton.tsx'
import { PluginView } from '../plugins/PluginView.tsx'
import { usePluginClients } from '../plugins/PluginClients.tsx'
import { inATeam, PANEL_VIEWS } from './PanelViews.tsx'
import type { PanelContext } from './PanelViews.tsx'
import { slotKey, WORK_TAB_KEY } from './slots.tsx'
import styles from './SidePanel.module.css'

export interface SidePanelProps {
  sessionId: string
  tabs: readonly SlotEntryView[]
  activeTab: string
  shellFocus?: PanelContext['shellFocus']
  conversation: ConversationState
  agent: PanelContext['agent']
  comms: PanelContext['comms']
  artifacts?: ArtifactsState
  onSelectTab: (key: string) => void
  onClose: () => void
  onOpenSubagent: (id: string) => void
}

function labelOf(entry: SlotEntryView): string {
  const label = entry.payload['label']
  return typeof label === 'string' ? label : entry.id
}

export function SidePanel({ sessionId, tabs, activeTab, shellFocus = null, conversation, agent, comms, artifacts = NO_ARTIFACTS, onSelectTab, onClose, onOpenSubagent }: SidePanelProps) {
  const clients = usePluginClients()
  const now = useClock()
  const { blocks, turnEnds } = conversation
  const work = useMemo(() => deriveAgentWork({ blocks, turnEnds }), [blocks, turnEnds])
  const context: PanelContext = { sessionId, blocks, agent, now, comms, work, artifacts, shellFocus, onOpenSubagent }
  const shown = tabs.filter((entry) => PANEL_VIEWS[slotKey(entry)]?.visible?.(context) ?? (entry.payload['visibleFor'] !== 'team' || inATeam(context)))
  const activeTabKey = activeTab === 'core/shells' ? WORK_TAB_KEY : activeTab
  const activeEntry = shown.find((entry) => slotKey(entry) === activeTabKey) ?? shown[0]
  const activeKey = activeEntry === undefined ? null : slotKey(activeEntry)
  const ActiveView = activeEntry === undefined ? undefined : PANEL_VIEWS[slotKey(activeEntry)]?.View

  return (
    <aside className={styles['panel']} aria-label="Side panel" data-testid="side-panel">
      <div className={cx('titlebar-drag', styles['strip'])}>
        <div className={styles['tabs']} role="tablist">
          {shown.map((entry) => {
            const key = slotKey(entry)
            const view = PANEL_VIEWS[key]
            const Icon = view?.icon ?? Wrench
            const count = view?.count(context) ?? null
            const label = labelOf(entry)
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={key === activeKey}
                title={label}
                aria-label={count !== null && count > 0 ? `${label}, ${String(count)}` : label}
                data-testid={`panel-tab-${entry.id}`}
                className={cx(styles['tab'], key === activeKey && styles['active'])}
                onClick={() => { onSelectTab(key) }}
              >
                <Icon aria-hidden="true" />
                {count !== null && count > 0 && <span className={styles['count']} aria-hidden="true">{count}</span>}
              </button>
            )
          })}
        </div>
        <span className={styles['spacer']} />
        <IconButton icon={X} label="Close side panel" onClick={onClose} />
      </div>
      <div className={cx(styles['content'], 'scroll')}>
        {ActiveView !== undefined && <ActiveView {...context} />}
        {ActiveView === undefined && activeEntry !== undefined && clients.has(activeEntry.plugin) && <PluginView plugin={activeEntry.plugin} view={activeEntry.id} sessionId={sessionId} />}
        {ActiveView === undefined && !(activeEntry !== undefined && clients.has(activeEntry.plugin)) && <div className={styles['empty']}>This tab has no view yet.</div>}
      </div>
    </aside>
  )
}
