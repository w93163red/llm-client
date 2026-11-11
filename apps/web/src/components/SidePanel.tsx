import { Wrench, X } from 'lucide-react'
import type { SlotEntryView } from '@mishu/protocol'
import type { ConversationState } from '../conversation/reducer.ts'
import { cx } from '../lib/cx.ts'
import { IconButton } from './IconButton.tsx'
import { PANEL_VIEWS } from './PanelViews.tsx'
import type { PanelContext } from './PanelViews.tsx'
import { slotKey } from './slots.tsx'
import styles from './SidePanel.module.css'

export interface SidePanelProps {
  tabs: readonly SlotEntryView[]
  activeTab: string
  conversation: ConversationState
  agent: PanelContext['agent']
  comms: PanelContext['comms']
  now: number
  onSelectTab: (key: string) => void
  onClose: () => void
}

function labelOf(entry: SlotEntryView): string {
  const label = entry.payload['label']
  return typeof label === 'string' ? label : entry.id
}

// Five tabs with full labels need about 400 px; the panel has 325 px for the strip.
const COMPACT_FROM = 5

export function SidePanel({ tabs, activeTab, conversation, agent, comms, now, onSelectTab, onClose }: SidePanelProps) {
  const context: PanelContext = { blocks: conversation.blocks, agent, now, comms }
  const shown = tabs.filter((entry) => PANEL_VIEWS[slotKey(entry)]?.visible?.(context) ?? true)
  const activeEntry = shown.find((entry) => slotKey(entry) === activeTab) ?? shown[0]
  const compact = shown.length >= COMPACT_FROM
  const activeKey = activeEntry === undefined ? null : slotKey(activeEntry)
  const ActiveView = activeEntry === undefined ? undefined : PANEL_VIEWS[slotKey(activeEntry)]?.View

  return (
    <aside className={styles['panel']} aria-label="Side panel" data-testid="side-panel">
      <div className={styles['strip']}>
        <div className={styles['tabs']} role="tablist">
          {shown.map((entry) => {
            const key = slotKey(entry)
            const view = PANEL_VIEWS[key]
            const Icon = view?.icon ?? Wrench
            const count = view?.count(context) ?? null
            const label = labelOf(entry)
            const iconOnly = compact && key !== activeKey
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={key === activeKey}
                title={label}
                {...(iconOnly ? { 'aria-label': count !== null && count > 0 ? `${label}, ${String(count)}` : label } : {})}
                data-testid={`panel-tab-${entry.id}`}
                className={cx(styles['tab'], key === activeKey && styles['active'])}
                onClick={() => { onSelectTab(key) }}
              >
                <Icon />
                <span hidden={iconOnly}>{label}</span>
                {count !== null && count > 0 && <span className={styles['count']}>{count}</span>}
              </button>
            )
          })}
        </div>
        <span className={styles['spacer']} />
        <IconButton icon={X} label="Close side panel" onClick={onClose} />
      </div>
      <div className={cx(styles['content'], 'scroll')}>
        {ActiveView !== undefined && <ActiveView {...context} />}
        {ActiveView === undefined && <div className={styles['empty']}>This tab has no view yet.</div>}
      </div>
    </aside>
  )
}
