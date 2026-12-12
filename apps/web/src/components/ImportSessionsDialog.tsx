import { useEffect, useId, useState } from 'react'
import { IMPORT_LIST_LIMIT } from '@mishu/protocol'
import type { AgentId, AgentInfo, ImportableSession } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { cx } from '../lib/cx.ts'
import { formatAgo, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { distinctFolders, filterImportable, importTitle, messageCount, shortFolder, UNTITLED } from '../sessions/importing.ts'
import { useImportable } from '../state/useImportable.ts'
import { useNow } from '../state/useNow.ts'
import { AgentTile } from './AgentTile.tsx'
import { Dialog, dialogStyles as styles } from './Dialog.tsx'
import local from './ImportSessionsDialog.module.css'

const MINUTE_MS = 60 * 1000

export interface ImportSessionsDialogProps {
  readonly api: Api
  readonly initialAgent?: AgentId | undefined
  readonly cwd?: string | undefined
  readonly onOpen: (sessionId: string) => void
  readonly onClose: () => void
}

const failureText = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : 'The session could not be imported.')

interface RowProps {
  readonly session: ImportableSession
  readonly agent: AgentId
  readonly home: string | null
  readonly now: number
  readonly importing: string | null
  readonly onImport: (session: ImportableSession) => void
  readonly onOpen: (sessionId: string) => void
}

function Row({ session, agent, home, now, importing, onImport, onOpen }: RowProps) {
  const name = AGENT_NAMES[agent]
  const title = session.title ?? UNTITLED
  const busy = importing === session.agentSessionId
  const locked = importing !== null
  return (
    <li className={local['row']} data-testid="import-row" data-session={session.agentSessionId}>
      <div className={local['text']}>
        <div className={local['title']} data-testid="import-title">{title}</div>
        <div className={local['meta']}>
          <span className={local['folder']} title={session.cwd} data-testid="import-folder">{shortFolder(session.cwd, home)}</span>
          {session.updatedAt !== null && (
            <span title={new Date(session.updatedAt).toLocaleString()} data-testid="import-when">{formatAgo(secondsBetween(session.updatedAt, now))}</span>
          )}
          {session.messages !== undefined && <span>{messageCount(session.messages)}</span>}
          {session.recentlyActive && <span className={cx(local['tag'], local['warnTag'])} data-testid="import-active-tag">Active recently</span>}
          {session.imported !== null && <span className={local['tag']}>In Mishu</span>}
        </div>
        {session.recentlyActive && session.imported === null && (
          <div className={local['warn']} data-testid="import-active-note">{`Active in the last 10 minutes. It may still be open in ${name}.`}</div>
        )}
      </div>
      {session.imported === null ? (
        <button type="button" className={local['action']} data-testid="import-button" aria-label={`Import ${title}`} disabled={locked} onClick={() => { onImport(session) }}>
          {busy ? 'Importing' : 'Import'}
        </button>
      ) : (
        <button type="button" className={local['action']} data-testid="import-open" aria-label={`Open ${title} in Mishu`} disabled={locked} onClick={() => { if (session.imported !== null) onOpen(session.imported) }}>
          Open
        </button>
      )}
    </li>
  )
}

export function ImportSessionsDialog({ api, initialAgent, cwd, onOpen, onClose }: ImportSessionsDialogProps) {
  const id = useId()
  const now = useNow(MINUTE_MS)
  const [agents, setAgents] = useState<readonly AgentInfo[] | null>(null)
  const [agentsFailure, setAgentsFailure] = useState<string | null>(null)
  const [picked, setPicked] = useState<AgentId | null>(null)
  const [home, setHome] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState(cwd ?? '')
  const [scoped, setScoped] = useState(cwd !== undefined)
  const [importing, setImporting] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.listAgents().then(
      (all) => { if (live) setAgents(all.filter((candidate) => candidate.installed)) },
      (error: unknown) => { if (live) setAgentsFailure(error instanceof Error && error.message !== '' ? error.message : 'Could not load the agents.') },
    )
    api.listFolders().then(
      (listing) => { if (live) setHome(listing.home) },
      () => undefined,
    )
    return () => { live = false }
  }, [api])

  const installed = agents ?? []
  const agent = installed.find((candidate) => candidate.id === picked)?.id ?? installed.find((candidate) => candidate.id === initialAgent)?.id ?? installed[0]?.id ?? null
  const { state, retry } = useImportable(api, agent, scoped ? folder : undefined)
  const name = agent === null ? '' : AGENT_NAMES[agent]
  const list = state.status === 'ready' ? state.list : null
  const folders = list === null ? [] : distinctFolders(list.sessions, folder)
  const shown = list === null ? [] : filterImportable(list.sessions, query, folder)

  const choose = (next: AgentId) => {
    setPicked(next)
    setFailure(null)
  }

  const run = async (session: ImportableSession) => {
    if (agent === null) return
    const title = importTitle(session)
    setImporting(session.agentSessionId)
    setFailure(null)
    try {
      const { session: created } = await api.importSession({
        agent,
        agentSessionId: session.agentSessionId,
        cwd: session.cwd,
        ...(title === undefined ? {} : { title }),
        ...(session.updatedAt === null ? {} : { updatedAt: session.updatedAt }),
      })
      onOpen(created.id)
    } catch (error) {
      setFailure(failureText(error))
      setImporting(null)
    }
  }

  return (
    <Dialog title="Import an earlier session" titleId={`${id}-title`} testId="import-dialog" busy={importing !== null} onClose={onClose}>
      {agentsFailure !== null && <div className={styles['failure']} role="alert" data-testid="import-error">{agentsFailure}</div>}
      {agents !== null && agent === null && <p className={styles['sub']} data-testid="import-empty">No agent is installed, so there is nothing to import from.</p>}
      {agent !== null && (
        <>
          <p className={styles['sub']} data-testid="import-standing-note">{`If this session is still open in ${name}, close it there first. Both would write into the same history.`}</p>
          <div className={local['agents']} role="radiogroup" aria-label="Agent">
            {installed.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                role="radio"
                aria-checked={candidate.id === agent}
                className={local['agent']}
                data-testid={`import-agent-${candidate.id}`}
                disabled={importing !== null}
                onClick={() => { choose(candidate.id) }}
              >
                <AgentTile agent={candidate.id} />
                {AGENT_NAMES[candidate.id]}
              </button>
            ))}
          </div>
          <div className={local['filters']}>
            <input
              type="search"
              className={cx(styles['input'], local['search'])}
              aria-label="Search sessions"
              placeholder="Search by title, folder or id"
              data-autofocus
              data-testid="import-search"
              spellCheck={false}
              value={query}
              onChange={(event) => { setQuery(event.target.value) }}
            />
            <select
              className={cx(styles['select'], local['folderSelect'])}
              aria-label="Folder"
              data-testid="import-folder"
              value={folder}
              onChange={(event) => {
                setScoped(false)
                setFolder(event.target.value)
              }}
            >
              <option value="">All folders</option>
              {folders.map((path) => <option key={path} value={path} title={path}>{shortFolder(path, home)}</option>)}
            </select>
          </div>
          {list?.store !== undefined && <p className={local['caption']} data-testid="import-store">{`Read from ${list.store}`}</p>}
          {state.status === 'loading' && <p className={styles['sub']} role="status" data-testid="import-loading">{`Loading the sessions of ${name}`}</p>}
          {state.status === 'failed' && (
            <div className={local['problem']}>
              <div className={styles['failure']} role="alert" data-testid="import-error">{state.message}</div>
              <button type="button" className={styles['cancel']} data-testid="import-retry" onClick={retry}>Retry</button>
            </div>
          )}
          {list !== null && list.sessions.length === 0 && <p className={styles['sub']} data-testid="import-empty">{`${name} has no earlier sessions to import.`}</p>}
          {list !== null && list.sessions.length > 0 && shown.length === 0 && <p className={styles['sub']} data-testid="import-empty">No session matches.</p>}
          {shown.length > 0 && (
            <ul className={cx(local['list'], 'scroll')} aria-label={`Sessions of ${name}`} data-testid="import-list">
              {shown.map((session) => (
                <Row key={session.agentSessionId} session={session} agent={agent} home={home} now={now} importing={importing} onImport={(chosen) => { void run(chosen) }} onOpen={onOpen} />
              ))}
            </ul>
          )}
          {list?.truncated === true && <p className={styles['sub']} data-testid="import-truncated">{`Showing the ${String(IMPORT_LIST_LIMIT)} most recent sessions. Search or filter to find older ones.`}</p>}
        </>
      )}
      {failure !== null && <div className={styles['failure']} role="alert" data-testid="dialog-error">{failure}</div>}
      <div className={styles['actions']}>
        <button type="button" className={styles['cancel']} data-testid="dialog-cancel" disabled={importing !== null} onClick={onClose}>Close</button>
      </div>
    </Dialog>
  )
}
