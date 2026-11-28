import { RequestError } from '@agentclientprotocol/sdk'
import type { SessionInfo } from '@agentclientprotocol/sdk'
import { IMPORT_LIST_LIMIT, RECENTLY_ACTIVE_MS } from '@mishu/protocol'
import type { AgentId, EventDraft, ImportableSession, Session, SessionId } from '@mishu/protocol'
import { SessionError } from './session-error.ts'

const AGENT_NAMES: Readonly<Record<AgentId, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  dsh: 'DeepSeek Harness',
  pi: 'Pi',
  fake: 'The fake agent',
}

export const agentName = (agent: AgentId): string => AGENT_NAMES[agent]

const AUTH_REQUIRED = -32000
const RESOURCE_NOT_FOUND = -32002
const INVALID_PARAMS = -32602
const NO_SUCH_SESSION = /no rollout found|session not found|not found/i

function detailsOf(error: RequestError): string {
  const data: unknown = error.data
  return typeof data === 'object' && data !== null && 'details' in data && typeof data.details === 'string' ? data.details : ''
}

function saysNoSuchSession(error: RequestError): boolean {
  if (error.code === RESOURCE_NOT_FOUND) return true
  const details = detailsOf(error)
  return NO_SUCH_SESSION.test(details) || (error.code === INVALID_PARAMS && NO_SUCH_SESSION.test(error.message))
}

const isoOrNull = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

function messageCountOf(info: SessionInfo): number | undefined {
  const count = info._meta?.['messageCount']
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : undefined
}

export function importableOf(infos: readonly SessionInfo[], imported: ReadonlyMap<string, SessionId>, now: number): { sessions: ImportableSession[]; truncated: boolean } {
  const seen = new Set<string>()
  const sessions: ImportableSession[] = []
  for (const info of infos) {
    if (seen.has(info.sessionId) || !info.cwd.startsWith('/')) continue
    seen.add(info.sessionId)
    const updatedAt = isoOrNull(info.updatedAt)
    const messages = messageCountOf(info)
    const title = typeof info.title === 'string' && info.title.trim() !== '' ? info.title.trim() : null
    sessions.push({
      agentSessionId: info.sessionId,
      cwd: info.cwd,
      title,
      updatedAt,
      ...(messages === undefined ? {} : { messages }),
      imported: imported.get(info.sessionId) ?? null,
      recentlyActive: updatedAt !== null && now - Date.parse(updatedAt) < RECENTLY_ACTIVE_MS,
    })
  }
  sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { sessions: sessions.slice(0, IMPORT_LIST_LIMIT), truncated: sessions.length > IMPORT_LIST_LIMIT }
}

export function importedIds(sessions: readonly Session[], agent: AgentId): Map<string, SessionId> {
  const found = new Map<string, SessionId>()
  for (const session of sessions) if (session.agent === agent && session.agentSessionId !== undefined) found.set(session.agentSessionId, session.id)
  return found
}

export function listFailure(agent: AgentId, error: unknown): SessionError {
  const name = agentName(agent)
  if (error instanceof RequestError && error.code === AUTH_REQUIRED) return new SessionError('agent-unavailable', `${name} is not signed in, so it cannot list its sessions. Sign in to ${name} in a terminal, then try again.`)
  const reason = error instanceof Error ? error.message : String(error)
  return new SessionError('agent-unavailable', `${name} could not list its sessions: ${reason}`)
}

export function loadFailure(agent: AgentId, error: unknown): SessionError {
  const name = agentName(agent)
  if (error instanceof RequestError && error.code === AUTH_REQUIRED) return new SessionError('agent-unavailable', `${name} is not signed in, so it cannot open that session. Sign in to ${name} in a terminal, then try again.`)
  if (error instanceof RequestError && saysNoSuchSession(error)) return new SessionError('not-found', `${name} no longer has that session. It may have been deleted, or it is too old for ${name} to load.`)
  const reason = error instanceof RequestError && detailsOf(error) !== '' ? detailsOf(error) : error instanceof Error ? error.message : String(error)
  return new SessionError('agent-unavailable', `${name} could not load that session: ${reason}`)
}

export function framedTurns(drafts: readonly EventDraft[]): EventDraft[] {
  const out: EventDraft[] = []
  const open = new Set<string>()
  let inTurn = false
  const closeTurn = (): void => {
    if (!inTurn) return
    for (const toolCallId of open) out.push({ kind: 'tool.end', toolCallId, ok: false, output: '', fullOutputLength: 0, durationMs: 0 })
    open.clear()
    out.push({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
    inTurn = false
  }
  for (const draft of drafts) {
    if (draft.kind === 'user') {
      closeTurn()
      out.push(draft, { kind: 'status', status: { state: 'running' } })
      inTurn = true
      continue
    }
    if (draft.kind === 'tool.start') open.add(draft.toolCallId)
    if (draft.kind === 'tool.end') open.delete(draft.toolCallId)
    if (!inTurn && draft.kind !== 'commands' && draft.kind !== 'title') {
      out.push({ kind: 'status', status: { state: 'running' } })
      inTurn = true
    }
    out.push(draft)
  }
  closeTurn()
  return out
}

export function userMessagesOf(drafts: readonly EventDraft[]): number {
  return drafts.filter((draft) => draft.kind === 'user').length
}
