import { Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { IMPORT_LIST_LIMIT } from '@mishu/protocol'
import type { AgentId, AgentInfo, ImportableSession } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { cn } from '../lib/utils.ts'
import { formatAgo, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { distinctFolders, filterImportable, importTitle, messageCount, shortFolder, UNTITLED } from '../sessions/importing.ts'
import { useImportable } from '../state/useImportable.ts'
import { useNow } from '../state/useNow.ts'
import { AgentTile } from './AgentTile.tsx'
import { Dialog } from './Dialog.tsx'
import { Select } from './Fields.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { DialogFooter } from './ui/dialog.tsx'
import { FieldError } from './ui/field.tsx'
import { InputGroup, InputGroupAddon, InputGroupInput } from './ui/input-group.tsx'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from './ui/item.tsx'

const MINUTE_MS = 60 * 1000
const NOTE = 'm-0 text-xs/[17px] text-muted-foreground [overflow-wrap:anywhere]'
const FAILURE = 'rounded-md bg-destructive/10 px-2.5 py-2 text-xs/[17px]'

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
    <li data-testid="import-row" data-session={session.agentSessionId}>
      <Item size="xs" variant="muted" className="gap-x-2.5 gap-y-1.5 rounded-xl px-2.5 py-2">
        <ItemContent className="min-w-45 gap-0.5">
          <ItemTitle className="line-clamp-none text-[13px]/[19px] [overflow-wrap:anywhere]" data-testid="import-title">{title}</ItemTitle>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs/[17px] text-muted-foreground">
            <span className="[overflow-wrap:anywhere]" title={session.cwd} data-testid="import-folder">{shortFolder(session.cwd, home)}</span>
            {session.updatedAt !== null && (
              <span title={new Date(session.updatedAt).toLocaleString()} data-testid="import-when">{formatAgo(secondsBetween(session.updatedAt, now))}</span>
            )}
            {session.messages !== undefined && <span>{messageCount(session.messages)}</span>}
            {session.recentlyActive && <Badge variant="secondary" className="bg-(--warn-tertiary) text-(--warn-label)" data-testid="import-active-tag">Active recently</Badge>}
            {session.imported !== null && <Badge variant="outline" className="text-muted-foreground">In Mishu</Badge>}
          </div>
          {session.recentlyActive && session.imported === null && (
            <ItemDescription className="line-clamp-none text-xs/[17px] text-(--warn-label) [overflow-wrap:anywhere]" data-testid="import-active-note">{`Active in the last 10 minutes. It may still be open in ${name}.`}</ItemDescription>
          )}
        </ItemContent>
        <ItemActions>
          {session.imported === null ? (
            <Button variant="outline" size="sm" data-testid="import-button" aria-label={`Import ${title}`} disabled={locked} onClick={() => { onImport(session) }}>
              {busy ? 'Importing' : 'Import'}
            </Button>
          ) : (
            <Button variant="outline" size="sm" data-testid="import-open" aria-label={`Open ${title} in Mishu`} disabled={locked} onClick={() => { if (session.imported !== null) onOpen(session.imported) }}>
              Open
            </Button>
          )}
        </ItemActions>
      </Item>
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
      {agentsFailure !== null && <FieldError className={FAILURE} data-testid="import-error">{agentsFailure}</FieldError>}
      {agents !== null && agent === null && <p className={NOTE} data-testid="import-empty">No agent is installed, so there is nothing to import from.</p>}
      {agent !== null && (
        <>
          <p className={NOTE} data-testid="import-standing-note">{`If this session is still open in ${name}, close it there first. Both would write into the same history.`}</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Agent">
            {installed.map((candidate) => (
              <Button
                key={candidate.id}
                variant="outline"
                size="sm"
                role="radio"
                aria-checked={candidate.id === agent}
                className="rounded-full px-2.5 text-xs text-muted-foreground aria-checked:bg-muted aria-checked:text-foreground"
                data-testid={`import-agent-${candidate.id}`}
                disabled={importing !== null}
                onClick={() => { choose(candidate.id) }}
              >
                <AgentTile agent={candidate.id} />
                {AGENT_NAMES[candidate.id]}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <InputGroup className="h-8 min-w-40 flex-[1_1_160px] rounded-xl">
              <InputGroupAddon><Search /></InputGroupAddon>
              <InputGroupInput
                type="search"
                className="text-[13px]/5 md:text-[13px]/5"
                aria-label="Search sessions"
                placeholder="Search by title, folder or id"
                data-autofocus
                data-testid="import-search"
                spellCheck={false}
                value={query}
                onChange={(event) => { setQuery(event.target.value) }}
              />
            </InputGroup>
            <Select
              className="min-w-35 flex-[1_1_140px] text-ellipsis"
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
            </Select>
          </div>
          {list?.store !== undefined && <p className={cn(NOTE, 'text-[11px]/4')} data-testid="import-store">{`Read from ${list.store}`}</p>}
          {state.status === 'loading' && <p className={NOTE} role="status" data-testid="import-loading">{`Loading the sessions of ${name}`}</p>}
          {state.status === 'failed' && (
            <div className="flex flex-col items-start gap-2">
              <FieldError className={cn(FAILURE, 'self-stretch')} data-testid="import-error">{state.message}</FieldError>
              <Button variant="outline" data-testid="import-retry" onClick={retry}>Retry</Button>
            </div>
          )}
          {list !== null && list.sessions.length === 0 && <p className={NOTE} data-testid="import-empty">{`${name} has no earlier sessions to import.`}</p>}
          {list !== null && list.sessions.length > 0 && shown.length === 0 && <p className={NOTE} data-testid="import-empty">No session matches.</p>}
          {shown.length > 0 && (
            <ul className="m-0 flex max-h-[40vh] list-none flex-col gap-0.5 overflow-y-auto p-0" aria-label={`Sessions of ${name}`} data-testid="import-list">
              {shown.map((session) => (
                <Row key={session.agentSessionId} session={session} agent={agent} home={home} now={now} importing={importing} onImport={(chosen) => { void run(chosen) }} onOpen={onOpen} />
              ))}
            </ul>
          )}
          {list?.truncated === true && <p className={NOTE} data-testid="import-truncated">{`Showing the ${String(IMPORT_LIST_LIMIT)} most recent sessions. Search or filter to find older ones.`}</p>}
        </>
      )}
      {failure !== null && <FieldError className={FAILURE} data-testid="dialog-error">{failure}</FieldError>}
      <DialogFooter className="mt-1.5">
        <Button variant="outline" data-testid="dialog-cancel" disabled={importing !== null} onClick={onClose}>Close</Button>
      </DialogFooter>
    </Dialog>
  )
}
