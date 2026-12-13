import { ArrowUp, Bot, Check, ChevronDown, Cpu, Download, Gauge, MessageSquarePlus, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CODEX_CONTEXT_WINDOWS, valueLabel } from '@mishu/protocol'
import type { AgentCommand, AgentId, AgentInfo, SelectOption, SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { useAttachments } from '../attachments/useAttachments.ts'
import { mentionsStillIn, withoutMention } from '../composer/completion.ts'
import { placeholderFor, sendKeyLabel } from '../composer/sendKey.ts'
import { useComposerInput } from '../composer/useComposerInput.ts'
import { cn } from '../lib/utils.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { agentDetail, canInstall, cwdProblem, installTag, isInstalling, newSessionDefaults, recentFolders } from '../sessions/newSession.ts'
import { AgentTile } from './AgentTile.tsx'
import { AttachButton, AttachDropZone, AttachmentTray } from './Attachments.tsx'
import { MentionStrip } from './Chips.tsx'
import { ComposerField } from './ComposerField.tsx'
import { ValueList } from './ConfigSettings.tsx'
import { FolderPicker } from './FolderPicker.tsx'
import { ImportSessionsDialog } from './ImportSessionsDialog.tsx'
import { SettingsPopover } from './SettingsPopover.tsx'
import { SettingsBack, SettingsRow, SettingsSwitchRow } from './SettingsRows.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty.tsx'
import { InputGroup, InputGroupAddon, InputGroupButton } from './ui/input-group.tsx'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from './ui/item.tsx'

export interface NewSessionProps {
  initialCwd?: string | undefined
  api: Api
  sessions: readonly SessionView[]
  onCreated: (session: SessionView) => void
  onOpenSession: (sessionId: string) => void
}

const INSTALL_POLL_MS = 1000
const MODEL_PAGE = 'model'
const CONTEXT_WINDOW = {
  id: 'context-window',
  name: 'Context window',
  type: 'select',
  source: 'config-option',
  currentValue: 'default',
  options: [
    { value: 'default', name: 'Default' },
    ...CODEX_CONTEXT_WINDOWS.map((size) => ({ value: String(size), name: size.toLocaleString('en-US') })),
  ],
} satisfies SelectOption

const NO_COMMANDS: readonly AgentCommand[] = []
const FAILURE = 'px-4 text-xs text-destructive'
const AGENT_ROW = 'min-h-8 w-full flex-nowrap items-start gap-2.5 rounded-xl border-transparent px-2.5 py-2 text-left text-[13px] hover:bg-muted focus-visible:bg-muted aria-disabled:cursor-not-allowed'

export function NewSession({ initialCwd, api, sessions, onCreated, onOpenSession }: NewSessionProps) {
  const [agents, setAgents] = useState<readonly AgentInfo[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pickedAgent, setPickedAgent] = useState<AgentId | null>(null)
  const [typedCwd, setTypedCwd] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [mentioned, setMentioned] = useState<readonly string[]>([])
  const [announced, setAnnounced] = useState<{ readonly agent: AgentId; readonly commands: readonly AgentCommand[] } | null>(null)
  const [offered, setOffered] = useState<{ readonly agent: AgentId; readonly option: SelectOption | null } | null>(null)
  const [pickedModel, setPickedModel] = useState<{ readonly agent: AgentId; readonly value: string } | null>(null)
  const [contextWindow, setContextWindow] = useState<SessionView['codexContextWindow']>()
  const windowOption = { ...CONTEXT_WINDOW, currentValue: contextWindow === undefined ? 'default' : String(contextWindow) }
  const [askFirst, setAskFirst] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const created = useRef<SessionView | null>(null)

  useEffect(() => {
    let current = true
    api.listAgents().then(
      (loaded) => { if (current) setAgents(loaded) },
      (error: unknown) => { if (current) setLoadError(error instanceof Error ? error.message : 'Could not load the agents.') },
    )
    return () => { current = false }
  }, [api])

  const installing = isInstalling(agents)
  useEffect(() => {
    if (!installing) return
    let current = true
    const timer = setInterval(() => {
      api.listAgents().then(
        (loaded) => { if (current) setAgents(loaded) },
        () => undefined,
      )
    }, INSTALL_POLL_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [api, installing])

  const chooseAgent = (id: AgentId) => {
    setPickedAgent(id)
    setPickedModel(null)
  }

  const install = (id: AgentId) => {
    setInstallError(null)
    api.installAgent(id).then(
      (loaded) => {
        setAgents(loaded)
        chooseAgent(id)
      },
      (error: unknown) => { setInstallError(error instanceof Error ? error.message : 'Could not start the install.') },
    )
  }

  const defaults = agents === null ? null : newSessionDefaults(sessions, agents)
  const agent = pickedAgent ?? defaults?.agent ?? null
  const cwd = typedCwd ?? initialCwd ?? defaults?.cwd ?? ''
  const recents = recentFolders(sessions)
  const chosen = agents?.find((entry) => entry.id === agent)
  const fetchedModel = offered !== null && offered.agent === agent ? offered.option : null
  const modelPick = pickedModel !== null && pickedModel.agent === agent ? pickedModel.value : null
  const modelOption = fetchedModel !== null && modelPick !== null ? { ...fetchedModel, currentValue: modelPick } : fetchedModel
  const strictModeId = chosen?.strictMode.via === 'session-mode' ? chosen.strictMode.modeId : null
  const folderProblem = cwdProblem(cwd)
  const message = text.trim()
  const attachments = useAttachments({ agent })
  const strandedReason = !attachments.support.ok && attachments.items.some((item) => item.kind === 'image') ? attachments.support.reason : null
  const canSend = !busy && chosen !== undefined && folderProblem === null && (message !== '' || attachments.images.length > 0 || attachments.files.length > 0) && attachments.settled && strandedReason === null

  const send = async () => {
    if (!canSend) return
    setBusy(true)
    setFailure(null)
    try {
      created.current ??= await api.createSession({
        agent: chosen.id,
        cwd: cwd.trim(),
        ...(askFirst && strictModeId !== null ? { agentMode: strictModeId } : {}),
        ...(modelPick === null ? {} : { model: modelPick }),
        ...(chosen.id === 'codex' && contextWindow !== undefined ? { codexContextWindow: contextWindow } : {}),
      })
      await api.prompt(created.current.id, message, { images: attachments.images, files: attachments.files, mentions: mentionsStillIn(message, mentioned) })
      onCreated(created.current)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'The server refused the request.'
      setFailure(created.current === null ? `Could not start the session: ${reason}` : `The session was created but the message was not sent: ${reason}`)
      setBusy(false)
    }
  }

  useEffect(() => {
    if (agent === null) return undefined
    let current = true
    api.agentCommands(agent).then(
      (commands) => { if (current) setAnnounced({ agent, commands }) },
      () => undefined,
    )
    return () => { current = false }
  }, [api, agent])

  useEffect(() => {
    if (agent === null) return undefined
    let current = true
    api.agentModel(agent).then(
      (option) => { if (current) setOffered({ agent, option }) },
      () => undefined,
    )
    return () => { current = false }
  }, [api, agent])

  const input = useComposerInput({
    text,
    setText,
    skillSource: agent === 'codex' ? 'catalog' : null,
    commands: announced !== null && announced.agent === agent ? announced.commands : NO_COMMANDS,
    cwd: folderProblem === null && cwd.trim() !== '' ? cwd.trim() : null,
    onMention: (path) => { setMentioned((current) => (current.includes(path) ? current : [...current, path])) },
    onSend: () => { void send() },
  })

  return (
    <section aria-label="New session" className="relative flex min-h-0 flex-1 flex-col items-center bg-background px-1.5 pb-3.5" data-testid="new-session">
      <Empty className="min-h-0 border-0 p-6">
        <EmptyHeader>
          <EmptyMedia variant="icon"><MessageSquarePlus /></EmptyMedia>
          <EmptyTitle>Start a session</EmptyTitle>
          <EmptyDescription>Pick the folder and the agent below, then describe the task.</EmptyDescription>
        </EmptyHeader>
      </Empty>
      <div className="relative w-[min(712px,100%)]">
        <Button variant="ghost" size="xs" className="mb-1 h-7 rounded-lg px-2 text-[13px] font-normal text-muted-foreground hover:text-foreground" data-testid="import-entry" disabled={chosen === undefined || busy || created.current !== null} onClick={() => { setImporting(true) }}>
          <Download aria-hidden="true" />
          Import an earlier session
        </Button>
        <AttachDropZone attachments={attachments} className="@container/composer relative z-1 flex flex-col gap-2" data-testid="new-composer">
          <InputGroup className="h-auto flex-col items-stretch rounded-3xl border-border bg-card shadow-sm">
            <AttachmentTray attachments={attachments} />
            <MentionStrip paths={mentionsStillIn(text, mentioned)} onRemove={(path) => { setText(withoutMention(text, path)); setMentioned((current) => current.filter((entry) => entry !== path)) }} />
            <ComposerField input={input} placeholder={placeholderFor('Ask anything…', input.mode)} rows={1} />
            {(failure ?? loadError) !== null && <div className={FAILURE} role="alert">{failure ?? loadError}</div>}
            {strandedReason !== null && <div className={FAILURE} role="alert">{`${strandedReason}. Remove the images to send.`}</div>}
            {folderProblem !== null && cwd !== '' && <div className={FAILURE}>{folderProblem}</div>}
            <InputGroupAddon align="block-end" className="min-w-0 gap-1 px-2 pb-2">
              <AttachButton attachments={attachments} className={undefined} />
              <FolderPicker api={api} cwd={cwd} recents={recents} disabled={created.current !== null} onChange={setTypedCwd} />
              <SettingsPopover
                trigger={
                  <>
                    {chosen !== undefined && <AgentTile agent={chosen.id} />}
                    <span className="max-w-60 truncate">{chosen === undefined ? 'No agent available' : [AGENT_NAMES[chosen.id], ...(modelOption === null ? [] : [valueLabel(modelOption)]), ...(askFirst && strictModeId !== null ? ['Ask first'] : [])].join(', ')}</span>
                    <ChevronDown className="size-3 flex-none text-muted-foreground/70" />
                  </>
                }
                triggerTestId="session-settings"
                triggerLabel="Session settings"
                popoverTestId="session-popover"
                placement="composer"
                disabled={created.current !== null}
                {...(modelOption === null ? {} : { modelPage: MODEL_PAGE })}
              >
                {(nav) =>
                  nav.page === 'agent' && agents !== null ? (
                    <>
                      <SettingsBack name="Agent" onBack={nav.back} />
                      {installError !== null && <div className="px-2.5 pb-1 text-xs text-destructive" role="alert">{installError}</div>}
                      <div role="menu" aria-label="Agent" className="flex flex-col gap-0.5">
                        {agents.map((entry) => {
                          const failed = entry.install?.state === 'failed'
                          const selectable = entry.installed || canInstall(entry)
                          return (
                            <Item
                              key={entry.id}
                              size="xs"
                              className={AGENT_ROW}
                              render={
                                <button
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={entry.id === agent}
                                  aria-disabled={!selectable}
                                  data-nav=""
                                  data-autofocus={entry.id === agent ? '' : undefined}
                                  data-testid={`agent-option-${entry.id}`}
                                  onClick={() => {
                                    if (!entry.installed) {
                                      if (canInstall(entry)) install(entry.id)
                                      return
                                    }
                                    chooseAgent(entry.id)
                                    nav.back()
                                  }}
                                />
                              }
                            >
                              <ItemMedia className={cn('mt-0.5', !selectable && 'opacity-55')}><AgentTile agent={entry.id} /></ItemMedia>
                              <ItemContent className="min-w-0">
                                <ItemTitle className={cn('text-[13px]/5', !selectable && 'opacity-55')}>
                                  {AGENT_NAMES[entry.id]}
                                  {!entry.installed && <Badge variant="outline" className="font-medium text-muted-foreground">{installTag(entry)}</Badge>}
                                </ItemTitle>
                                <ItemDescription className={cn('line-clamp-none text-xs/[17px] [overflow-wrap:anywhere] whitespace-pre-line', failed && 'text-destructive')} role={failed ? 'alert' : undefined}>{agentDetail(entry)}</ItemDescription>
                              </ItemContent>
                              {entry.id === agent && <Check className="size-3.5 flex-none self-center text-foreground" />}
                            </Item>
                          )
                        })}
                      </div>
                    </>
                  ) : nav.page === MODEL_PAGE && modelOption !== null ? (
                    <ValueList option={modelOption} back={nav.back} onPick={(value) => { if (agent !== null) setPickedModel({ agent, value }) }} />
                  ) : nav.page === CONTEXT_WINDOW.id && agent === 'codex' ? (
                    <ValueList option={windowOption} back={nav.back} onPick={(value) => { setContextWindow(CODEX_CONTEXT_WINDOWS.find((size) => String(size) === value)) }} />
                  ) : (
                    <>
                      <SettingsRow
                        rowKey="agent"
                        testId="agent-picker"
                        icon={chosen === undefined ? <Bot /> : <AgentTile agent={chosen.id} />}
                        name="Agent"
                        value={chosen === undefined ? 'No agent available' : AGENT_NAMES[chosen.id]}
                        valueTestId="agent-current"
                        disabled={agents === null}
                        onOpen={() => { nav.go('agent') }}
                      />
                      {modelOption !== null && (
                        <SettingsRow
                          rowKey="model"
                          testId="model-picker"
                          icon={<Cpu />}
                          name="Model"
                          value={valueLabel(modelOption)}
                          valueTestId="model-current"
                          title={modelOption.description}
                          onOpen={() => { nav.go(MODEL_PAGE) }}
                        />
                      )}
                      {agent === 'codex' && (
                        <SettingsRow
                          rowKey={CONTEXT_WINDOW.id}
                          testId="context-window-picker"
                          icon={<Gauge />}
                          name={CONTEXT_WINDOW.name}
                          value={valueLabel(windowOption)}
                          valueTestId="context-window-current"
                          onOpen={() => { nav.go(CONTEXT_WINDOW.id) }}
                        />
                      )}
                      {strictModeId !== null && (
                        <SettingsSwitchRow
                          rowKey="strict"
                          testId="strict-toggle"
                          icon={<ShieldCheck />}
                          name="Ask before edits"
                          title="Ask before the agent edits files or runs commands"
                          checked={askFirst}
                          onToggle={() => { setAskFirst(!askFirst) }}
                        />
                      )}
                    </>
                  )
                }
              </SettingsPopover>
              <span className="flex-1" />
              <InputGroupButton
                variant="default"
                size="icon-sm"
                className="ml-1 rounded-full"
                aria-label="Send"
                title={`Send (${sendKeyLabel(input.mode)})`}
                data-testid="start-button"
                data-send-key={input.mode}
                disabled={!canSend}
                onClick={() => void send()}
              >
                <ArrowUp />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </AttachDropZone>
      </div>
      {importing && <ImportSessionsDialog api={api} initialAgent={chosen?.id} onOpen={(id) => { setImporting(false); onOpenSession(id) }} onClose={() => { setImporting(false) }} />}
    </section>
  )
}
