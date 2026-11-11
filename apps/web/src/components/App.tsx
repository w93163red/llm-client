import { useCallback, useEffect, useState } from 'react'
import type { PermissionOptionKind, SessionView, SlotEntryView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { cx } from '../lib/cx.ts'
import { defaultSession } from '../sessions/active.ts'
import { ApiProvider } from '../state/api-context.tsx'
import { useRoute } from '../state/route.ts'
import { useSessions } from '../state/useSessions.ts'
import { useNow } from '../state/useNow.ts'
import { useTheme } from '../state/theme.ts'
import { useConversation } from '../state/useConversation.ts'
import { useReviewLog } from '../state/useReviewLog.ts'
import { useSlot } from '../state/useSlot.ts'
import { Conversation } from './Conversation.tsx'
import { MainHeader } from './MainHeader.tsx'
import { NewSession } from './NewSession.tsx'
import { Rail } from './Rail.tsx'
import { SettingsDialog } from './settings/SettingsDialog.tsx'
import { Sidebar } from './Sidebar.tsx'
import { SidePanel, SUBAGENT_PREFIX } from './SidePanel.tsx'
import { BUILTIN_PANEL_TABS, WidgetSlot } from './slots.tsx'
import styles from './App.module.css'

const NO_ENTRIES: readonly SlotEntryView[] = []

export function App({ api }: { api: Api }) {
  const [theme, cycleTheme] = useTheme()
  const { sessions, loaded, error, refresh } = useSessions(api)
  const now = useNow(1000)
  const widgets = useSlot(api, 'sessions.widget', NO_ENTRIES)
  const { route, settings, select, startNew, openSettings, closeSettings } = useRoute()
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [panelOpen, setPanelOpen] = useState(true)
  const [panelTab, setPanelTab] = useState('core/shells')
  const [subagentIds, setSubagentIds] = useState<readonly string[]>([])
  const panelTabs = useSlot(api, 'panel.tab', BUILTIN_PANEL_TABS)
  const settingsSections = useSlot(api, 'settings.section', NO_ENTRIES)

  const creating = route.kind === 'new' || (route.kind === 'none' && loaded && sessions.length === 0)
  const selected: SessionView | null = creating
    ? null
    : route.kind === 'session'
      ? (sessions.find((session) => session.id === route.id) ?? null)
      : defaultSession(sessions)

  const conversation = useConversation(api, selected?.id ?? null)
  const reviews = useReviewLog(api, selected?.id ?? null)

  const markSeen = selected?.unseen === true ? selected.id : null
  useEffect(() => {
    if (markSeen === null) return
    void api.markSeen(markSeen).then(refresh)
  }, [api, markSeen, refresh])

  const started = useCallback(async (session: SessionView) => {
    await refresh()
    select(session.id)
  }, [refresh, select])

  const selectedId = selected?.id ?? null

  const showTab = useCallback((key: string) => {
    setPanelTab(key)
    setPanelOpen(true)
  }, [])

  const openChildren = useCallback((parent: SessionView) => {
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
      <div className={cx(styles['app'], !sidebarOpen && styles['noSidebar'], !(panelOpen && selected !== null) && styles['noPanel'])}>
        <Rail theme={theme} onCycleTheme={cycleTheme} settingsOpen={settings !== null} onOpenSettings={openSettings} />
        <Sidebar
          sessions={sessions}
          error={error}
          selectedId={selected?.id ?? null}
          drafting={creating}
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
            drafting={creating}
            onNewSession={startNew}
            onShowSidebar={() => { setSidebarOpen(true) }}
            onTogglePanel={() => { setPanelOpen(!panelOpen) }}
            onOpenReview={() => { showTab('core/review') }}
          />
          {creating ? (
            <NewSession api={api} sessions={sessions} onCreated={(session) => void started(session)} />
          ) : selected === null ? (
            <div className={styles['blank']}>{loaded ? 'Session not found' : 'Loading sessions'}</div>
          ) : (
            <Conversation
              session={selected}
              state={conversation}
              now={now}
              reviews={reviews}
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
        {settings !== null && <SettingsDialog entries={settingsSections} route={settings} onClose={closeSettings} />}
      </div>
    </ApiProvider>
  )
}
