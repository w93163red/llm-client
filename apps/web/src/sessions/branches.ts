import type { BranchContext, FileChanges, SessionView, UserOrigin } from '@mishu/protocol'
import type { ConversationView, Item } from '../conversation/items.ts'

export const STOP_FIRST = 'Stop the turn first'
export const SUB_SESSION = 'This is a sub-session another agent started; branch its parent session instead'
export const NOTHING_TO_RETRY = 'Nothing to retry: the last turn was not started by you'
export const NO_SNAPSHOT = 'No file snapshot was taken before this message'

export const FILES_LIMITS =
  'Restores files inside this folder that .gitignore does not ignore, whoever changed them. It does not undo files outside the folder, ignored files such as node_modules or .env, anything a command did besides writing files (installs, databases, network calls), or changes you made yourself after this point: those are overwritten, so check the list.'

export const CONTEXT_SENTENCE: Record<BranchContext, string | null> = {
  forked: "The agent's memory is cut at this point.",
  replayed:
    'This agent cannot cut its memory at a point. Mishu starts a new agent session and sends it the earlier messages as text; tool calls and file contents are not included.',
  fresh: null,
}

export const CONTEXT_MARKER: Record<BranchContext, string | null> = {
  forked: "The agent's memory was cut here",
  replayed: 'Earlier messages were sent to the agent as text',
  fresh: null,
}

const RUNNING = new Set<SessionView['status']>(['running', 'needs-permission'])

export function branchBlockedReason(session: SessionView): string | undefined {
  if (session.parent !== undefined) return SUB_SESSION
  return RUNNING.has(session.status) ? STOP_FIRST : undefined
}

export interface RetryPoint {
  readonly userId: string
  readonly snapshot: boolean
  readonly messageId: string
}

interface UserEntry {
  readonly type: 'user'
  readonly id: string
  readonly origin?: UserOrigin | undefined
  readonly snapshot?: boolean | undefined
}

type TurnEntry = UserEntry | { readonly type: 'assistant'; readonly messageId: string } | { readonly type: Exclude<Item['type'], 'user' | 'assistant'> }

export function retryPoint(blocks: readonly TurnEntry[]): RetryPoint | null {
  const user = blocks.findLastIndex((block) => block.type === 'user')
  const turn = blocks[user]
  if (turn?.type !== 'user' || turn.origin !== undefined) return null
  const reply = blocks.findLast((block, index) => index > user && block.type === 'assistant')
  return reply?.type === 'assistant' ? { userId: turn.id, snapshot: turn.snapshot === true, messageId: reply.messageId } : null
}

export function firstUserAfterBranch(blocks: readonly TurnEntry[]): string | null {
  const marker = blocks.findIndex((block) => block.type === 'branch')
  if (marker < 0) return null
  const next = blocks.find((block, index) => index > marker && block.type === 'user' && block.origin === undefined)
  return next?.type === 'user' ? next.id : null
}

export interface VersionGroup {
  readonly siblings: readonly SessionView[]
  readonly index: number
}

function groupOf(sessions: readonly SessionView[], current: SessionView, from: string, beforeUserId: string): VersionGroup | null {
  const source = from === current.id ? current : sessions.find((session) => session.id === from)
  const branches = sessions.filter((session) => session.branch?.from === from && session.branch.beforeUserId === beforeUserId)
  const siblings = [...(source === undefined ? [] : [source]), ...branches].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const index = siblings.findIndex((session) => session.id === current.id)
  return siblings.length < 2 || index < 0 ? null : { siblings, index }
}

export function versionGroups(sessions: readonly SessionView[], current: SessionView, userId: string, replacement: boolean): VersionGroup[] {
  const replaced = replacement && current.branch !== undefined ? groupOf(sessions, current, current.branch.from, current.branch.beforeUserId) : null
  const own = groupOf(sessions, current, current.id, userId)
  return [replaced, own].filter((group) => group !== null)
}

export function changeCount(changes: FileChanges): number {
  return changes.added.length + changes.modified.length + changes.deleted.length + changes.more
}

export const filesChange = (count: number): string => `${String(count)} ${count === 1 ? 'file changes' : 'files change'}`

export function liveStatusOf(session: SessionView | null, conversation: Pick<ConversationView, 'synced' | 'run' | 'permissions'>): SessionView | null {
  if (session === null || !conversation.synced) return session
  const status: SessionView['status'] = conversation.run.state === 'running' ? (conversation.permissions.length > 0 ? 'needs-permission' : 'running') : RUNNING.has(session.status) ? 'idle' : session.status
  return status === session.status ? session : { ...session, status }
}
