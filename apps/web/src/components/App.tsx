import { useCallback, useEffect, useState } from 'react'
import type { Api } from '../api/client.ts'
import type { SessionSummary } from '../api/types.ts'
import { cx } from '../lib/cx.ts'
import { defaultSession } from '../sessions/active.ts'
import { ApiProvider } from '../state/api-context.tsx'
import { useRouteSession } from '../state/route.ts'
import { useSessions } from '../state/useSessions.ts'
import { useNow } from '../state/useNow.ts'
import { useTheme } from '../state/theme.ts'
import { useSlot } from '../state/useSlot.ts'
import { MainHeader } from './MainHeader.tsx'
import { Rail } from './Rail.tsx'
import { Sidebar } from './Sidebar.tsx'
import { FALLBACK_WIDGETS, WidgetSlot } from './slots.tsx'
import styles from './App.module.css'

export function App({ api }: { api: Api }) {
  const [theme, cycleTheme] = useTheme()
  const { sessions, error, refresh } = useSessions(api)
  const now = useNow(1000)
  const widgets = useSlot(api, 'sessions.widget', FALLBACK_WIDGETS)
  const [routeId, select] = useRouteSession()
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [panelOpen, setPanelOpen] = useState(true)

  const selected: SessionSummary | null =
    sessions.find((session) => session.id === routeId) ?? (routeId === null ? defaultSession(sessions) : null)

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
          onOpenChildren={() => { setPanelOpen(true) }}
          onCollapse={() => { setSidebarOpen(false) }}
        />
        <main className={styles['main']}>
          <MainHeader
            session={selected}
            title={null}
            sidebarOpen={sidebarOpen}
            panelOpen={panelOpen}
            onNewSession={() => void newSession()}
            onShowSidebar={() => { setSidebarOpen(true) }}
            onTogglePanel={() => { setPanelOpen(!panelOpen) }}
            onOpenReview={() => { setPanelOpen(true) }}
          />
          <div className={styles['blank']}>{selected === null ? 'Select a session' : selected.title}</div>
        </main>
        <aside aria-label="Side panel" />
      </div>
    </ApiProvider>
  )
}
