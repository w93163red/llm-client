import { useCallback, useEffect, useState } from 'react'
import type { PermissionOptionKind } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import type { SessionSummary } from '../api/types.ts'
import { cx } from '../lib/cx.ts'
import { defaultSession } from '../sessions/active.ts'
import { ApiProvider } from '../state/api-context.tsx'
import { useRouteSession } from '../state/route.ts'
import { useSessions } from '../state/useSessions.ts'
import { useNow } from '../state/useNow.ts'
import { useTheme } from '../state/theme.ts'
import { useConversation } from '../state/useConversation.ts'
import { useSlot } from '../state/useSlot.ts'
import { Conversation } from './Conversation.tsx'
import { MainHeader } from './MainHeader.tsx'
import { Rail } from './Rail.tsx'
import { Sidebar } from './Sidebar.tsx'
import { SidePanel, SUBAGENT_PREFIX } from './SidePanel.tsx'
import { FALLBACK_PANEL_TABS, FALLBACK_WIDGETS, WidgetSlot } from './slots.tsx'
import styles from './App.module.css'

export function App({ api }: { api: Api }) {
  const [theme, cycleTheme] = useTheme()
  const { sessions, error, refresh } = useSessions(api)
  const now = useNow(1000)
  const widgets = useSlot(api, 'sessions.widget', FALLBACK_WIDGETS)
  const [routeId, select] = useRouteSession()
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [panelOpen, setPanelOpen] = useState(true)
  const [panelTab, setPanelTab] = useState('core/shells')
  const [subagentIds, setSubagentIds] = useState<readonly string[]>([])
  const panelTabs = useSlot(api, 'panel.tab', FALLBACK_PANEL_TABS)

  const selected: SessionSummary | null =
    sessions.find((session) => session.id === routeId) ?? (routeId === null ? defaultSession(sessions) : null)

  const conversation = useConversation(api, selected?.id ?? null)

  const markSeen = selected?.unseen === true ? selected.id : null
  useEffect(() => {
    if (markSeen === null) return
    void api.markSeen(markSeen).then(refresh)
  }, [api, markSeen, refresh])

  const newSession = useCallback(async () => {
    if (selected === null) return
    const created = await api.createSession({ agent: selected.agent, cwd: selected.cwd })
    await refresh()
    select(created.id)
  }, [api, refresh, select, selected])

  const selectedId = selected?.id ?? null

  const showTab = useCallback((key: string) => {
    setPanelTab(key)
    setPanelOpen(true)
  }, [])

  const openChildren = useCallback((parent: SessionSummary) => {
    const kids = sessions.filter((session) => session.parent === parent.id)
    const first = kids.find((kid) => kid.status === 'running' || kid.status === 'needs-permission') ?? kids[0]
    setSubagentIds((known) => [...known, ...kids.map((kid) => kid.id).filter((id) => !known.includes(id))])
    if (first !== undefined) showTab(`${SUBAGENT_PREFIX}${first.id}`)
  }, [sessions, showTab])

  const closeSubagent = useCallback((id: string) => {
    setSubagentIds((known) => known.filter((id_) => id_ !== id))
    setPanelTab((current) => (current === `${SUBAGENT_PREFIX}${id}` ? 'core/shells' : current))
  }, [])

  const openSubagents = subagentIds.flatMap((id) => sessions.find((session) => session.id === id) ?? [])
  const send = useCallback(async (text: string) => {
    if (selectedId === null) return
    await api.prompt(selectedId, text)
    await refresh()
  }, [api, refresh, selectedId])
  const stop = useCallback(() => {
    if (selectedId !== null) void api.cancel(selectedId).then(refresh)
  }, [api, refresh, selectedId])
  const answer = useCallback(async (requestId: string, kind: PermissionOptionKind) => {
    if (selectedId === null) return
    await api.answerPermission(selectedId, { requestId, kind })
    await refresh()
  }, [api, refresh, selectedId])

  return (
    <ApiProvider api={api}>
      <div className={cx(styles['app'], !sidebarOpen && styles['noSidebar'], !panelOpen && styles['noPanel'])}>
        <Rail theme={theme} onCycleTheme={cycleTheme} />
        <Sidebar
          sessions={sessions}
          error={error}
          selectedId={selected?.id ?? null}
          now={now}
          footer={<WidgetSlot entries={widgets} />}
          onSelect={select}
          onOpenChildren={openChildren}
          onCollapse={() => { setSidebarOpen(false) }}
        />
        <main className={styles['main']}>
          <MainHeader
            session={selected}
            title={conversation.title}
            sidebarOpen={sidebarOpen}
            panelOpen={panelOpen}
            onNewSession={() => void newSession()}
            onShowSidebar={() => { setSidebarOpen(true) }}
            onTogglePanel={() => { setPanelOpen(!panelOpen) }}
            onOpenReview={() => { showTab('core/review') }}
          />
          {selected === null ? (
            <div className={styles['blank']}>Select a session</div>
          ) : (
            <Conversation
              session={selected}
              state={conversation}
              now={now}
              onOpenShells={() => { showTab('core/shells') }}
              onSend={send}
              onStop={stop}
              onAnswer={answer}
            />
          )}
        </main>
        {panelOpen && selected !== null && (
          <SidePanel
            api={api}
            tabs={panelTabs}
            subagents={openSubagents}
            activeTab={panelTab}
            conversation={conversation}
            agent={selected.agent}
            now={now}
            onSelectTab={setPanelTab}
            onCloseSubagent={closeSubagent}
            onClose={() => { setPanelOpen(false) }}
          />
        )}
      </div>
    </ApiProvider>
  )
}
