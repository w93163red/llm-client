import { Bot, Copy, CornerLeftUp, FolderInput, FolderOpen, Hash, Link2, ListTree, Pencil, Quote, RotateCcw, Send, SquareArrowOutUpRight, Square, Trash2, Undo2 } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { branchBlockedReason, NOTHING_TO_RETRY } from '../sessions/branches.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import { deleteBlocker } from '../sessions/remove.ts'
import { delegationDepth, MAX_DELEGATION_DEPTH, parentOf, relativesOf } from '../sessions/comms.ts'
import { item, SEPARATOR, withoutDanglingSeparators } from './entries.ts'
import type { MenuEntry } from './entries.ts'

export interface MenuDeps {
  readonly sessions: readonly SessionView[]
  readonly commsEnabled: boolean
  readonly open: (id: string) => void
  readonly rename: (session: SessionView) => void
  readonly copy: (text: string) => void
  readonly stop: (session: SessionView) => void
  readonly remove: (session: SessionView) => void
  readonly ask: (from: SessionView, prompt: string) => void
  readonly message: (from: SessionView, to: readonly SessionView[], text: string) => void
  readonly quote: (text: string) => void
  readonly edit: (userId: string) => void
  readonly rewind: (user: { readonly id: string; readonly snapshot: boolean }) => void
  readonly retry: (point: RetryPoint) => void
  readonly importFrom: (cwd: string) => void
}

export type MessageKind = 'user' | 'assistant' | 'tool'

export interface MessageTarget {
  readonly kind: MessageKind
  readonly text: string
  readonly math?: string | undefined
  readonly link?: string | undefined
  readonly child?: { readonly id: string; readonly title: string } | undefined
  readonly user?: { readonly id: string; readonly snapshot: boolean } | undefined
  readonly retry?: RetryPoint | null | undefined
}

const RUNNING = new Set<SessionView['status']>(['running', 'needs-permission'])

export const quoteBlock = (text: string): string =>
  text
    .replace(/\n+$/, '')
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n')

export function contextPrompt(session: SessionView, text: string): string {
  return `Context, a message from the session "${session.title}":\n\n${quoteBlock(text)}\n\n`
}

function askEntry(session: SessionView, deps: MenuDeps, prompt: string): MenuEntry {
  const deep = delegationDepth(session, deps.sessions) >= MAX_DELEGATION_DEPTH
  return item('ask', 'Ask another agent…', {
    icon: Bot,
    disabledReason: deep ? 'Sub-sessions go two levels deep, and this one is at the limit' : undefined,
    run: () => { deps.ask(session, prompt) },
  })
}

function messageEntry(session: SessionView, deps: MenuDeps, text: string): MenuEntry {
  const relatives = relativesOf(session, deps.sessions)
  return item('send-message', 'Send message…', {
    icon: Send,
    disabledReason: relatives.length === 0 ? 'This session has no parent or sub-sessions to message' : undefined,
    run: () => { deps.message(session, relatives, text) },
  })
}

export function sessionEntries(session: SessionView, deps: MenuDeps): MenuEntry[] {
  const parent = parentOf(session, deps.sessions)
  const children = deps.sessions.filter((other) => other.parent === session.id)
  const running = RUNNING.has(session.status)
  const comms: MenuEntry[] = !deps.commsEnabled
    ? []
    : [
        SEPARATOR,
        askEntry(session, deps, ''),
        ...(parent === null
          ? []
          : [item('message-session', 'Send message to this session…', { icon: Send, run: () => { deps.message(parent, [session], '') } })]),
        ...(children.length === 0
          ? []
          : [
              item('message-child', 'Send message to a sub-session…', { icon: Send, run: () => { deps.message(session, children, '') } }),
              item('children', 'Sub-sessions', {
                icon: ListTree,
                submenu: children.map((child) => item(`child-${child.id}`, child.title, { run: () => { deps.open(child.id) } })),
              }),
            ]),
      ]
  return withoutDanglingSeparators([
    item('open', 'Open', { icon: SquareArrowOutUpRight, run: () => { deps.open(session.id) } }),
    ...(parent === null ? [] : [item('open-parent', 'Open parent session', { icon: CornerLeftUp, run: () => { deps.open(parent.id) } })]),
    item('rename', 'Rename…', { icon: Pencil, run: () => { deps.rename(session) } }),
    item('copy-id', 'Copy session ID', { icon: Hash, run: () => { deps.copy(session.id) } }),
    item('copy-folder', 'Copy working folder', { icon: FolderOpen, run: () => { deps.copy(session.cwd) } }),
    item('stop', 'Stop the running turn', { icon: Square, disabledReason: running ? undefined : 'Nothing is running in this session', run: () => { deps.stop(session) } }),
    ...comms,
    SEPARATOR,
    item('delete', 'Delete…', { icon: Trash2, danger: true, disabledReason: deleteBlocker(session) ?? undefined, run: () => { deps.remove(session) } }),
  ])
}

export function folderEntries(cwd: string, deps: MenuDeps): MenuEntry[] {
  return [
    item('import-sessions', 'Import sessions from this folder', { icon: FolderInput, run: () => { deps.importFrom(cwd) } }),
    item('copy-folder-path', 'Copy folder path', { icon: FolderOpen, run: () => { deps.copy(cwd) } }),
  ]
}

const withSeparator = (entries: MenuEntry[]): MenuEntry[] => (entries.length === 0 ? [] : [SEPARATOR, ...entries])

const COPY_LABEL: Record<MessageKind, string> = { user: 'Copy message', assistant: 'Copy message', tool: 'Copy tool call' }

function branchEntries(target: MessageTarget, session: SessionView | null, deps: MenuDeps): MenuEntry[] {
  if (session === null) return []
  const blocked = branchBlockedReason(session)
  const { user, retry } = target
  return [
    ...(user === undefined
      ? []
      : [
          item('edit', 'Edit message', { icon: Pencil, disabledReason: blocked, run: () => { deps.edit(user.id) } }),
          item('rewind', 'Rewind to before this message', { icon: Undo2, disabledReason: blocked, run: () => { deps.rewind(user) } }),
        ]),
    ...(retry === undefined
      ? []
      : [item('retry', 'Retry', { icon: RotateCcw, disabledReason: blocked ?? (retry === null ? NOTHING_TO_RETRY : undefined), run: () => { if (retry !== null) deps.retry(retry) } })]),
  ]
}

export function messageEntries(target: MessageTarget, session: SessionView | null, deps: MenuDeps): MenuEntry[] {
  const text = target.text
  const agents: MenuEntry[] =
    session === null || !deps.commsEnabled ? [] : [SEPARATOR, askEntry(session, deps, contextPrompt(session, text)), messageEntry(session, deps, quoteBlock(text))]
  const child = target.child
  return withoutDanglingSeparators([
    item('copy', COPY_LABEL[target.kind], { icon: Copy, run: () => { deps.copy(text) } }),
    ...(target.math === undefined ? [] : [item('copy-math', 'Copy LaTeX', { icon: Copy, run: () => { deps.copy(target.math ?? '') } })]),
    ...(target.link === undefined ? [] : [item('copy-link', 'Copy link', { icon: Link2, run: () => { deps.copy(target.link ?? '') } })]),
    item('quote', 'Quote in the composer', { icon: Quote, run: () => { deps.quote(quoteBlock(text)) } }),
    ...withSeparator(branchEntries(target, session, deps)),
    ...agents,
    ...(child === undefined ? [] : [SEPARATOR, item('open-child', `Open sub-session "${child.title}"`, { icon: SquareArrowOutUpRight, run: () => { deps.open(child.id) } })]),
  ])
}
