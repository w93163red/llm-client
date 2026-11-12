import { ArrowUp, Bot, Check, ChevronDown, Folder, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { AgentId, AgentInfo, SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { useAttachments } from '../attachments/useAttachments.ts'
import { cx } from '../lib/cx.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { agentDetail, canInstall, cwdProblem, installTag, isInstalling, newSessionDefaults } from '../sessions/newSession.ts'
import { AgentTile } from './AgentTile.tsx'
import { AttachButton, AttachDropZone, AttachmentTray } from './Attachments.tsx'
import { SettingsPopover } from './SettingsPopover.tsx'
import { SettingsBack, SettingsRow, SettingsSwitchRow } from './SettingsRows.tsx'
import styles from './NewSession.module.css'

export interface NewSessionProps {
  api: Api
  sessions: readonly SessionView[]
  onCreated: (session: SessionView) => void
}

const INSTALL_POLL_MS = 1000

export function NewSession({ api, sessions, onCreated }: NewSessionProps) {
  const [agents, setAgents] = useState<readonly AgentInfo[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pickedAgent, setPickedAgent] = useState<AgentId | null>(null)
  const [typedCwd, setTypedCwd] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [askFirst, setAskFirst] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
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

  const install = (id: AgentId) => {
    setInstallError(null)
    api.installAgent(id).then(
      (loaded) => {
        setAgents(loaded)
        setPickedAgent(id)
      },
      (error: unknown) => { setInstallError(error instanceof Error ? error.message : 'Could not start the install.') },
    )
  }

  const defaults = agents === null ? null : newSessionDefaults(sessions, agents)
  const agent = pickedAgent ?? defaults?.agent ?? null
  const cwd = typedCwd ?? defaults?.cwd ?? ''
  const chosen = agents?.find((entry) => entry.id === agent)
  const strictModeId = chosen?.strictMode.via === 'session-mode' ? chosen.strictMode.modeId : null
  const folderProblem = cwdProblem(cwd)
  const message = text.trim()
  const attachments = useAttachments({ agent })
  const strandedReason = !attachments.support.ok && attachments.items.length > 0 ? attachments.support.reason : null
  const canSend = !busy && chosen !== undefined && folderProblem === null && (message !== '' || attachments.images.length > 0) && attachments.settled && strandedReason === null

  const send = async () => {
    if (!canSend) return
    setBusy(true)
    setFailure(null)
    try {
      created.current ??= await api.createSession({
        agent: chosen.id,
        cwd: cwd.trim(),
        ...(askFirst && strictModeId !== null ? { agentMode: strictModeId } : {}),
      })
      await api.prompt(created.current.id, message, attachments.images)
      onCreated(created.current)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'The server refused the request.'
      setFailure(created.current === null ? `Could not start the session: ${reason}` : `The session was created but the message was not sent: ${reason}`)
      setBusy(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  return (
    <div className={styles['stage']} data-testid="new-session">
      <div className={styles['hero']}>
        <div className={styles['title']}>
          <div className={styles['mark']}>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
              <path d="M6.2 12.5 9.2 3.5" />
              <path d="M9.6 12.5l2.2-6.5" />
            </svg>
          </div>
          <h1>Mishu</h1>
          <span className={styles['cap']}>alpha</span>
        </div>

        <label className={styles['ws']}>
          <Folder />
          <input
            className={styles['cwd']}
            aria-label="Folder"
            placeholder="/absolute/path/to/your/project"
            spellCheck={false}
            value={cwd}
            disabled={created.current !== null}
            onChange={(event) => { setTypedCwd(event.target.value) }}
          />
        </label>

        <AttachDropZone attachments={attachments} className={styles['composer']} data-testid="new-composer">
          <AttachmentTray attachments={attachments} />
          <textarea
            className={styles['editor']}
            aria-label="Message"
            placeholder="Describe the task"
            rows={2}
            value={text}
            onChange={(event) => { setText(event.target.value) }}
            onKeyDown={onKeyDown}
          />
          {(failure ?? loadError) !== null && <div className={styles['failure']} role="alert">{failure ?? loadError}</div>}
          {strandedReason !== null && <div className={styles['failure']} role="alert">{`${strandedReason}. Remove the images to send.`}</div>}
          {folderProblem !== null && cwd !== '' && <div className={styles['failure']}>{folderProblem}</div>}
          <div className={styles['bar']}>
            <AttachButton attachments={attachments} className={styles['plus']} />
            <SettingsPopover
              trigger={
                <>
                  {chosen !== undefined && <AgentTile agent={chosen.id} />}
                  <span className={styles['summary']}>{chosen === undefined ? 'No agent available' : `${AGENT_NAMES[chosen.id]}${askFirst && strictModeId !== null ? ' · Ask first' : ''}`}</span>
                  <ChevronDown className={styles['chev']} />
                </>
              }
              triggerTestId="session-settings"
              triggerLabel="Session settings"
              popoverTestId="session-popover"
              placement="below"
              disabled={created.current !== null}
            >
              {(nav) =>
                nav.page === 'agent' && agents !== null ? (
                  <>
                    <SettingsBack name="Agent" onBack={nav.back} />
                    {installError !== null && <div className={styles['failure']} role="alert">{installError}</div>}
                    <div role="menu" aria-label="Agent" className={styles['agents']}>
                      {agents.map((entry) => {
                        const failed = entry.install?.state === 'failed'
                        const selectable = entry.installed || canInstall(entry)
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={entry.id === agent}
                            aria-disabled={!selectable}
                            className={cx(styles['item'], !selectable && styles['missing'])}
                            data-nav
                            data-autofocus={entry.id === agent ? '' : undefined}
                            data-testid={`agent-option-${entry.id}`}
                            onClick={() => {
                              if (!entry.installed) {
                                if (canInstall(entry)) install(entry.id)
                                return
                              }
                              setPickedAgent(entry.id)
                              nav.back()
                            }}
                          >
                            <AgentTile agent={entry.id} />
                            <span className={styles['who']}>
                              <span className={styles['nm']}>
                                {AGENT_NAMES[entry.id]}
                                {!entry.installed && <span className={styles['tag']}>{installTag(entry)}</span>}
                              </span>
                              <span className={cx(styles['sub'], failed && styles['error'])} role={failed ? 'alert' : undefined}>{agentDetail(entry)}</span>
                            </span>
                            {entry.id === agent && <Check className={styles['check']} />}
                          </button>
                        )
                      })}
                    </div>
                  </>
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
            <span className={styles['spacer']} />
            <button type="button" className={styles['send']} aria-label="Send" title="Send" data-testid="start-button" disabled={!canSend} onClick={() => void send()}>
              <ArrowUp />
            </button>
          </div>

        </AttachDropZone>
      </div>
    </div>
  )
}
