import { Wrench, X } from 'lucide-react'
import { useMemo } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { ConversationView } from '../conversation/items.ts'
import { NO_ARTIFACTS } from '../state/artifacts.tsx'
import type { ArtifactsState } from '../state/artifacts.tsx'
import { IconButton } from './IconButton.tsx'
import { PluginView } from '../plugins/PluginView.tsx'
import { usePluginClients } from '../plugins/PluginClients.tsx'
import { inATeam, PANEL_VIEWS } from './PanelViews.tsx'
import type { PanelContext } from './PanelViews.tsx'
import { slotKey, WORK_TAB_KEY } from './slots.tsx'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx'

export interface SidePanelProps {
  sessionId: string
  tabs: readonly SlotEntryView[]
  activeTab: string
  shellFocus?: PanelContext['shellFocus']
  conversation: ConversationView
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
  const { items, turnEnds } = conversation
  const work = useMemo(() => deriveAgentWork({ blocks: items, turnEnds }), [items, turnEnds])
  const context: PanelContext = { sessionId, items, agent, comms, work, artifacts, shellFocus, onOpenSubagent }
  const shown = tabs.filter((entry) => PANEL_VIEWS[slotKey(entry)]?.visible?.(context) ?? (entry.payload['visibleFor'] !== 'team' || inATeam(context)))
  const activeTabKey = activeTab === 'core/shells' ? WORK_TAB_KEY : activeTab
  const activeEntry = shown.find((entry) => slotKey(entry) === activeTabKey) ?? shown[0]
  const activeKey = activeEntry === undefined ? null : slotKey(activeEntry)
  const ActiveView = activeEntry === undefined ? undefined : PANEL_VIEWS[slotKey(activeEntry)]?.View

  return (
    <aside className="flex min-w-0 flex-col overflow-hidden border-l-[.5px] border-(--border-l4) bg-background" aria-label="Side panel" data-testid="side-panel">
      <Tabs
        value={activeKey}
        onValueChange={(value) => { onSelectTab(String(value)) }}
        className="titlebar-drag h-[52px] flex-none flex-row items-center gap-1 border-b-[.5px] border-(--border-l3) pr-2 pl-2.5 data-horizontal:flex-row"
      >
        <TabsList className="min-w-0 gap-0 overflow-x-auto rounded-none bg-transparent p-0 [scrollbar-width:none] group-data-horizontal/tabs:h-auto">
          {shown.map((entry) => {
            const key = slotKey(entry)
            const view = PANEL_VIEWS[key]
            const Icon = view?.icon ?? Wrench
            const count = view?.count(context) ?? null
            const label = labelOf(entry)
            return (
              <TabsTrigger
                key={key}
                value={key}
                title={label}
                aria-label={count !== null && count > 0 ? `${label}, ${String(count)}` : label}
                data-testid={`panel-tab-${entry.id}`}
                className="h-7 min-w-7 flex-none gap-1 rounded-(--r-sm) px-1.5 text-muted-foreground hover:bg-accent data-active:bg-(--tag-fill) data-active:text-foreground dark:data-active:bg-(--tag-fill) [&_svg:not([class*=size-])]:size-[15px]"
              >
                <Icon aria-hidden="true" />
                {count !== null && count > 0 && <span className="text-[11px] text-muted-foreground tabular-nums" aria-hidden="true">{count}</span>}
              </TabsTrigger>
            )
          })}
        </TabsList>
        <span className="flex-1" />
        <IconButton icon={X} label="Close side panel" onClick={onClose} />
      </Tabs>
      <div className="scroll flex min-h-0 flex-1 flex-col">
        {ActiveView !== undefined && <ActiveView {...context} />}
        {ActiveView === undefined && activeEntry !== undefined && clients.has(activeEntry.plugin) && <PluginView plugin={activeEntry.plugin} view={activeEntry.id} sessionId={sessionId} />}
        {ActiveView === undefined && !(activeEntry !== undefined && clients.has(activeEntry.plugin)) && <div className="p-6 text-[13px] text-muted-foreground">This tab has no view yet.</div>}
      </div>
    </aside>
  )
}
