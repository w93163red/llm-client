import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConfigChoice, PermissionOptionKind, PromptDelivery, SessionView, SlotEntryView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { defaultSession } from '../sessions/active.ts'
import { subagentOwner } from '../conversation/subagent-session.ts'
import { childLinks, parentOf } from '../sessions/comms.ts'
import { ApiProvider } from '../state/api-context.tsx'
import { LayoutProvider } from '../state/layout.tsx'
import { useShellVisibility } from '../state/useShellVisibility.ts'
import { SkillsPageProvider } from '../state/skills-page.tsx'
import { ArtifactsProvider, useArtifactsState } from '../state/artifacts.tsx'
import { WritingSettingsProvider, WritingUiProvider } from '../state/writing.tsx'
import type { PreviewSelection, PreviewUi, Quoted, WritingUi } from '../state/writing.tsx'
import { useRoute } from '../state/route.ts'
import type { Route } from '../state/route.ts'
import { useSessions } from '../state/useSessions.ts'
import { useSourceReload } from '../state/useSourceReload.ts'
import { useTheme } from '../state/theme.ts'
import { useSessionEnded } from '../state/session-guard.ts'
import { useAuth } from '../state/useAuth.ts'
import { useComms } from '../state/useComms.ts'
import { useConversation } from '../state/useConversation.ts'
import { liveStatusOf } from '../sessions/branches.ts'
import { useBranching } from '../state/useBranching.ts'
import { useDeleteSession } from '../state/useDeleteSession.ts'
import { MessageActionsProvider } from '../state/message-actions.tsx'
import type { MessageActions } from '../state/message-actions.tsx'
import { useOpenTerminals } from '../state/terminalOpen.ts'
import { useReviewLog } from '../state/useReviewLog.ts'
import { useSlot, useSlotState } from '../state/useSlot.ts'
import { builtinClients } from '../plugins/clients.ts'
import type { ClientLoaders } from '../plugins/clients.ts'
import { PluginClientsProvider } from '../plugins/PluginClients.tsx'
import { PluginView } from '../plugins/PluginView.tsx'
import { MenuProvider } from '../menu/MenuProvider.tsx'
import { SessionMenusProvider } from '../state/session-menus.tsx'
import { useSessionMenus } from '../state/useSessionMenus.ts'
import { AppFrame } from './AppFrame.tsx'
import { BranchDialogHost } from './BranchDialogs.tsx'
import { ConnectionBanner } from './ConnectionBanner.tsx'
import { Conversation } from './Conversation.tsx'
import { SubagentSession } from './SubagentSession.tsx'
import { DeleteSessionDialog } from './DeleteSessionDialog.tsx'
import { MainHeader } from './MainHeader.tsx'
import { NewSession } from './NewSession.tsx'
import { PluginsPage } from './PluginsPage.tsx'
import { Rail } from './Rail.tsx'
import { SessionEnded } from './SessionEnded.tsx'
import { SearchPalette } from './SearchPalette.tsx'
import { SessionDialogHost } from './SessionDialogs.tsx'
import { SettingsDialog } from './settings/SettingsDialog.tsx'
import { skillsPageId } from './settings/sections.ts'
import { Sidebar } from './Sidebar.tsx'
import { SidePanel } from './SidePanel.tsx'
import type { TranscriptJump } from './Transcript.tsx'
import { TerminalPanel } from './TerminalPanel.tsx'
import { ARTIFACT_TAB_KEY, BUILTIN_PANEL_TABS, FALLBACK_PREVIEW_TAB, PREVIEW_TAB_KEY, slotKey, WORK_TAB_KEY } from './slots.tsx'
import type { ChildLink } from './ToolRow.tsx'

const NO_ENTRIES: readonly SlotEntryView[] = []

export function App({ api, clients = builtinClients }: { api: Api; clients?: ClientLoaders }) {
  return (
    <LayoutProvider api={api}>
      <AppShell api={api} clients={clients} />
    </LayoutProvider>
  )
}

function AppShell({ api, clients }: { api: Api; clients: ClientLoaders }) {
  const [theme, cycleTheme] = useTheme()
  const auth = useAuth(api)
  const sessionEnded = useSessionEnded()
  const { sessions, loaded, error, refresh } = useSessions(api)
  const { route: addressed, settings, select, openSubagent, startNew, openPlugins, openPage, openChat, openSettings, closeSettings } = useRoute()
  const { sidebarOpen, panelOpen, setSidebarOpen, setPanelOpen, dismissSidebarOverlay, sidebarDocked } = useShellVisibility()
  const [searchOpen, setSearchOpen] = useState(false)
  const [jump, setJump] = useState<(TranscriptJump & { readonly sessionId: string }) | null>(null)
  const openTerminals = useOpenTerminals()
  const [panel, setPanel] = useState<{ key: string; shellFocus?: { sessionId: string } }>({ key: WORK_TAB_KEY })
  const [previews, setPreviews] = useState<Readonly<Record<string, PreviewSelection>>>({})
  const [quoted, setQuoted] = useState<Quoted | null>(null)
  const [commsNonce, setCommsNonce] = useState(0)
  const panelTabs = useSlot(api, 'panel.tab', BUILTIN_PANEL_TABS)
  const childrenSlot = useSlot(api, 'sessions.children', NO_ENTRIES)
  const opensOnChip = childrenSlot[0]?.payload['opens']
  const settingsSections = useSlot(api, 'settings.section', NO_ENTRIES)
  const railEntries = useSlotState(api, 'rail.entry', NO_ENTRIES)

  const page = addressed.kind === 'page' ? (railEntries.entries.find((entry) => entry.plugin === addressed.plugin && entry.id === addressed.id) ?? null) : null
  const pagePending = addressed.kind === 'page' && !railEntries.loaded
  const addressedPluginIsOff = addressed.kind === 'page' && page === null && !pagePending
  const route: Route = addressedPluginIsOff ? { kind: 'none' } : addressed
  const pluginsOpen = route.kind === 'plugins'
  const pageOpen = page !== null
  const overlayOpen = pluginsOpen || pageOpen || pagePending
  useSourceReload(api.plugins, !overlayOpen && !searchOpen && settings === null && !sessionEnded)
  const draftCwd = route.kind === 'new' ? route.cwd : undefined
  const creating = route.kind === 'new' || (route.kind === 'none' && loaded && sessions.length === 0)
  const selected: SessionView | null = creating
    ? null
    : route.kind === 'session'
      ? (sessions.find((session) => session.id === route.id) ?? null)
      : defaultSession(sessions)

  const conversation = useConversation(api, selected?.id ?? null)
  const conversationBlocks = conversation.blocks
  const subagentId = route.kind === 'session' ? route.subagent : undefined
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

  const openImported = useCallback((id: string) => {
    void refresh().then(() => { select(id) })
  }, [refresh, select])

  const selectedId = selected?.id ?? null
  const terminalOpen = openTerminals.isOpen(selectedId)
  const setTerminalOpen = useCallback((open: boolean) => {
    if (selectedId !== null) openTerminals.setOpen(selectedId, open)
  }, [openTerminals, selectedId])
  const openFromList = useCallback((id: string) => {
    const waitingAt = sessions.find((session) => session.id === id)?.waitingAt
    if (waitingAt === undefined) select(id)
    else window.location.hash = waitingAt
  }, [select, sessions])
  const forgetTerminal = useCallback((id: string) => { openTerminals.setOpen(id, false) }, [openTerminals])
  const deletion = useDeleteSession({ api, sessions, selectedId, select, startNew, refresh, onDeleted: forgetTerminal })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [])

  const pickResult = useCallback((sessionId: string, anchor: string | null) => {
    setSearchOpen(false)
    setJump((previous) => (anchor === null ? null : { sessionId, anchor, nonce: (previous?.nonce ?? 0) + 1 }))
    select(sessionId)
  }, [select])

  const handledJump = useRef(0)
  useEffect(() => {
    if (jump === null || subagentId !== undefined || jump.sessionId !== selectedId || !conversation.synced || handledJump.current === jump.nonce) return
    const owner = subagentOwner(conversationBlocks, jump.anchor)
    if (owner === null) return
    handledJump.current = jump.nonce
    openSubagent(jump.sessionId, owner)
  }, [jump, subagentId, selectedId, conversation.synced, conversationBlocks, openSubagent])

  const openSubagentFromUi = useCallback((toolCallId: string) => {
    if (selectedId === null) return
    setJump(null)
    openSubagent(selectedId, toolCallId)
  }, [selectedId, openSubagent])

  const showTab = useCallback((key: string) => {
    setPanel({ key })
    setPanelOpen(true)
  }, [setPanelOpen])

  const showShells = useCallback(() => {
    if (selectedId === null) return
    setPanel({ key: WORK_TAB_KEY, shellFocus: { sessionId: selectedId } })
    setPanelOpen(true)
  }, [selectedId, setPanelOpen])

  const revealArtifact = useCallback(() => { showTab(ARTIFACT_TAB_KEY) }, [showTab])
  const artifacts = useArtifactsState({ sessionId: selectedId, blocks: conversationBlocks, synced: conversation.synced, syncs: conversation.syncs, reveal: revealArtifact })

  const quote = useCallback((text: string) => { setQuoted((previous) => ({ text, nonce: (previous?.nonce ?? 0) + 1 })) }, [])

  const writingAvailable = panelTabs.some((entry) => slotKey(entry) === PREVIEW_TAB_KEY)
  const preview = selectedId === null ? undefined : previews[selectedId]
  const writingUi = useMemo<WritingUi & PreviewUi>(() => {
    const open = (selection: PreviewSelection) => {
      if (selectedId === null) return
      setPreviews((current) => ({ ...current, [selectedId]: { ...current[selectedId], ...selection } }))
      showTab(PREVIEW_TAB_KEY)
    }
    return {
      pdf: preview?.pdf ?? null,
      openPdf: (path) => { open({ mode: 'pdf', pdf: { kind: 'folder', path } }) },
      openUpload: (id, name) => { open({ mode: 'pdf', pdf: { kind: 'upload', id, name } }) },
      markdown: preview?.markdown ?? null,
      openMarkdown: (path) => { open({ mode: 'markdown', markdown: path }) },
      previewMode: preview?.mode ?? 'pdf',
      previewSource: preview?.source ?? null,
      writingAvailable,
      selectPreview: (mode) => { open({ mode }) },
      openProjectFile: (path) => {
        if (/\.pdf$/i.test(path)) open({ mode: 'pdf', pdf: { kind: 'folder', path } })
        else if (/\.(?:md|markdown)$/i.test(path)) open({ mode: 'markdown', markdown: path })
        else open({ mode: 'source', source: path })
      },
      quote,
      quoted,
    }
  }, [selectedId, preview, writingAvailable, quoted, quote, showTab])
  const tabs = preview !== undefined && !writingAvailable ? [...panelTabs, FALLBACK_PREVIEW_TAB] : panelTabs

  const openChildren = useCallback((parent: SessionView) => {
    select(parent.id)
    if (typeof opensOnChip === 'string') showTab(opensOnChip)
  }, [select, showTab, opensOnChip])

  const liveSelected = useMemo(() => liveStatusOf(selected, conversation), [selected, conversation])
  const branching = useBranching({ api, sessions, selected: liveSelected, select, refresh })

  const talk = useSessionMenus({
    api,
    sessions,
    selected: liveSelected,
    commsEnabled: typeof opensOnChip === 'string',
    select,
    refresh,
    requestDelete: deletion.request,
    quote,
    showTab,
    onTalked: () => { setCommsNonce((nonce) => nonce + 1) },
    branching: branching.menu,
  })
  const messageActions = useMemo<MessageActions | null>(
    () => (branching.actions === null ? null : { ...branching.actions, copy: talk.copy }),
    [branching.actions, talk.copy],
  )

  const sessionsKey = sessions.map((session) => `${session.id}:${session.status}:${session.runningSince ?? ''}`).join('|')
  const comms = useComms(api, selectedId, `${sessionsKey}#${String(conversation.lastSeq)}#${String(commsNonce)}`)
  const links = useMemo(
    () => (selectedId === null ? new Map<string, string>() : childLinks(conversation.blocks, selectedId, comms.teams)),
    [conversation.blocks, selectedId, comms.teams],
  )
  const childOf = useCallback((toolCallId: string): ChildLink | undefined => {
    const child = sessions.find((session) => session.id === links.get(toolCallId))
    return child === undefined ? undefined : { id: child.id, title: child.title, agent: child.agent }
  }, [links, sessions])

  const send = useCallback(async (text: string, attachments: PromptAttachments, deliver: PromptDelivery) => {
    if (selectedId === null) return
    await api.prompt(selectedId, text, attachments, deliver)
    await refresh()
  }, [api, refresh, selectedId])
  const stop = useCallback(() => {
    if (selectedId !== null) void api.cancel(selectedId).then(refresh)
  }, [api, refresh, selectedId])
  const editQueued = useCallback(async (messageId: string, text: string) => {
    if (selectedId === null) return
    try {
      await api.editQueued(selectedId, messageId, text)
    } finally {
      await refresh()
    }
  }, [api, refresh, selectedId])
  const removeQueued = useCallback(async (messageId: string) => {
    if (selectedId === null) return
    try {
      await api.removeQueued(selectedId, messageId)
    } finally {
      await refresh()
    }
  }, [api, refresh, selectedId])
  const resumeQueue = useCallback(async () => {
    if (selectedId === null) return
    try {
      await api.resumeQueue(selectedId)
    } finally {
      await refresh()
    }
  }, [api, refresh, selectedId])
  const setConfig = useCallback(async (configId: string, value: ConfigChoice) => {
    if (selectedId === null) return
    await api.setConfig(selectedId, configId, value)
    await refresh()
  }, [api, refresh, selectedId])
  const answer = useCallback(async (requestId: string, kind: PermissionOptionKind) => {
    if (selectedId === null) return
    await api.answerPermission(selectedId, { requestId, kind })
    await refresh()
  }, [api, refresh, selectedId])

  return (
    <ApiProvider api={api}>
      <MenuProvider>
      <SessionMenusProvider value={talk.menus}>
      <MessageActionsProvider value={messageActions}>
      <WritingSettingsProvider>
      <WritingUiProvider value={writingUi}>
      <ArtifactsProvider value={artifacts}>
      <SkillsPageProvider page={skillsPageId(settingsSections)}>
      <PluginClientsProvider loaders={clients}>
        <AppFrame sidebarOpen={sidebarOpen} panelShown={panelOpen && selected !== null && !overlayOpen} onCloseSidebar={() => { setSidebarOpen(false) }} onSidebarDocked={sidebarDocked} onClosePanel={() => { setPanelOpen(false) }}>
          <Rail onOpenChat={openChat} theme={theme} onCycleTheme={cycleTheme} settingsOpen={settings !== null} onOpenSettings={openSettings} searchOpen={searchOpen} onOpenSearch={() => { setSearchOpen(true) }} pluginsOpen={pluginsOpen} onOpenPlugins={openPlugins} terminalOpen={terminalOpen} onToggleTerminal={() => { setTerminalOpen(!terminalOpen) }} pluginEntries={railEntries.entries} activePage={page === null ? null : slotKey(page)} onOpenPage={(entry) => { openPage(entry.plugin, entry.id) }} {...(auth.required ? { onSignOut: auth.signOut } : {})} />
          <Sidebar
            sessions={sessions}
            error={error}
            selectedId={selected?.id ?? null}
            drafting={creating}
            onNewSession={startNew}
            onSelect={openFromList}
            showChildren={typeof opensOnChip === 'string'}
            onOpenChildren={openChildren}
            onCollapse={() => { setSidebarOpen(false) }}
            onDismissOverlay={dismissSidebarOverlay}
            onDelete={deletion.request}
          />
          <main className="relative col-start-3 flex min-w-0 flex-col bg-background">
            {pluginsOpen ? <PluginsPage /> : pagePending ? <div className="grid flex-1 place-items-center text-sm text-muted-foreground">Loading</div> : page !== null ? <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-background" data-testid="plugin-page" data-plugin={page.plugin} data-page={page.id}><PluginView plugin={page.plugin} view={page.id} /></div> : <>
            <MainHeader
              session={selected}
              parent={selected === null ? null : parentOf(selected, sessions)}
              title={conversation.title}
              sidebarOpen={sidebarOpen}
              panelOpen={panelOpen}
              drafting={creating}
              onShowSidebar={() => { setSidebarOpen(true) }}
              onNewSession={startNew}
              onTogglePanel={() => { setPanelOpen(!panelOpen) }}
              onOpenReview={() => { showTab('core/review') }}
              onDelete={deletion.request}
            />
            {creating ? (
              <NewSession key={draftCwd} initialCwd={draftCwd} api={api} sessions={sessions} onCreated={(session) => void started(session)} onOpenSession={openImported} />
            ) : selected === null ? (
              <div className="grid flex-1 place-items-center text-sm text-muted-foreground">{loaded ? 'Session not found' : 'Loading sessions'}</div>
            ) : (
              subagentId !== undefined ? (
                <SubagentSession
                  session={selected}
                  parentTitle={conversation.title ?? selected.title}
                  state={conversation}
                  subagentId={subagentId}
                  jump={jump?.sessionId === selected.id ? jump : undefined}
                  onOpenSubagent={openSubagentFromUi}
                  onOpenShells={showShells}
                  onAnswer={answer}
                  onStop={stop}
                />
              ) : (
                <Conversation
                  session={selected}
                  state={conversation}
                  childOf={childOf}
                  reviews={reviews}
                  onOpenShells={showShells}
                  onOpenSubagent={openSubagentFromUi}
                  onOpenWork={() => { showTab(WORK_TAB_KEY) }}
                  onSend={send}
                  onStop={stop}
                  onEditQueued={editQueued}
                  onRemoveQueued={removeQueued}
                  onResumeQueue={resumeQueue}
                  onConfig={setConfig}
                  onAnswer={answer}
                  jump={jump?.sessionId === selected.id ? jump : undefined}
                />
              )
            )}
            {terminalOpen && selected !== null && <TerminalPanel sessionId={selected.id} onHide={() => { setTerminalOpen(false) }} />}
            </>}
          </main>
          {panelOpen && selected !== null && !overlayOpen && (
            <SidePanel
              sessionId={selected.id}
              tabs={tabs}
              activeTab={panel.key}
              shellFocus={panel.shellFocus?.sessionId === selected.id ? panel.shellFocus : null}
              conversation={conversation}
              agent={selected.agent}
              comms={{ sessionId: selected.id, sessions, teams: comms.teams, messages: comms.messages }}
              artifacts={artifacts}
              onSelectTab={showTab}
              onClose={() => { setPanelOpen(false) }}
              onOpenSubagent={openSubagentFromUi}
            />
          )}
          <SessionDialogHost api={api} talk={talk} />
          <BranchDialogHost api={api} branching={branching} />
          {deletion.pending !== null && <DeleteSessionDialog session={deletion.pending} onConfirm={deletion.confirm} onCancel={deletion.cancel} />}
          {searchOpen && <SearchPalette api={api} onClose={() => { setSearchOpen(false) }} onPick={pickResult} />}
          {settings !== null && <SettingsDialog entries={settingsSections} route={settings} onClose={closeSettings} />}
          {sessionEnded && <SessionEnded />}
          <ConnectionBanner />
        </AppFrame>
      </PluginClientsProvider>
      </SkillsPageProvider>
      </ArtifactsProvider>
      </WritingUiProvider>
      </WritingSettingsProvider>
      </MessageActionsProvider>
      </SessionMenusProvider>
      </MenuProvider>
    </ApiProvider>
  )
}
