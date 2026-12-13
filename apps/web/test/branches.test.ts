import { describe, expect, it, vi } from 'vitest'
import { SessionView } from '@mishu/protocol'
import type { Item } from '../src/conversation/items.ts'
import { messageEntries } from '../src/menu/builders.ts'
import type { MenuDeps } from '../src/menu/builders.ts'
import type { MenuItem } from '../src/menu/entries.ts'
import { branchBlockedReason, changeCount, filesChange, firstUserAfterBranch, liveStatusOf, NOTHING_TO_RETRY, retryPoint, STOP_FIRST, SUB_SESSION, versionGroups } from '../src/sessions/branches.ts'
import { peekDraft, setDraft, takeDraft } from '../src/state/draft.ts'
import { summary } from './fixtures.ts'

const user = (id: string, extra: Partial<Extract<Item, { type: 'user' }>> = {}): Item => ({ type: 'user', id, text: id, at: '2026-11-10T11:58:48.000Z', ...extra })
const reply = (messageId: string): Item => ({ type: 'assistant', key: messageId, messageId, text: messageId, streaming: false })
const marker = (beforeUserId: string): Item => ({ type: 'branch', from: 'src', fromTitle: 'Source', beforeUserId, context: 'forked', filesRestored: false })

describe('branchBlockedReason', () => {
  it('names the reason a session cannot be branched', () => {
    expect(branchBlockedReason(summary('a', 'A', 'idle'))).toBeUndefined()
    expect(branchBlockedReason(summary('a', 'A', 'failed'))).toBeUndefined()
    expect(branchBlockedReason(summary('a', 'A', 'running'))).toBe(STOP_FIRST)
    expect(branchBlockedReason(summary('a', 'A', 'needs-permission'))).toBe(STOP_FIRST)
    expect(branchBlockedReason(summary('a', 'A', 'idle', { parent: 'p' }))).toBe(SUB_SESSION)
  })
})

describe('retryPoint', () => {
  it('points at the last user message and the last reply after it', () => {
    expect(retryPoint([user('u1'), reply('m1'), user('u2', { snapshot: true }), reply('m2'), reply('m3')])).toEqual({ userId: 'u2', snapshot: true, messageId: 'm3' })
  })

  it('has nothing to retry without a reply, or when a skill review started the turn', () => {
    expect(retryPoint([user('u1'), reply('m1'), user('u2')])).toBeNull()
    expect(retryPoint([user('u1'), reply('m1'), user('u2', { origin: 'skill-review' }), reply('m2')])).toBeNull()
    expect(retryPoint([])).toBeNull()
  })
})

describe('firstUserAfterBranch', () => {
  it('finds the first message after the marker, skipping skill-review rows', () => {
    expect(firstUserAfterBranch([user('u1'), marker('u2'), user('r', { origin: 'skill-review' }), user('u3')])).toBe('u3')
    expect(firstUserAfterBranch([user('u1'), marker('u2')])).toBeNull()
    expect(firstUserAfterBranch([user('u1')])).toBeNull()
  })
})

describe('versionGroups', () => {
  const source = summary('src', 'Source', 'idle')
  const branch = (id: string, ago: number, beforeUserId = 'u2') =>
    SessionView.parse({ ...summary(id, id, 'idle'), createdAt: new Date(Date.parse(source.createdAt) + ago).toISOString(), branch: { from: 'src', beforeUserId, context: 'forked', replayPending: false, filesRestored: false } })
  const b1 = branch('b1', 1000)
  const b2 = branch('b2', 2000)
  const other = branch('other', 3000, 'u1')

  it('lists the source and its branches at that message in creation order, under the replaced message', () => {
    const groups = versionGroups([b2, source, b1, other], source, 'u2', false)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.siblings.map((s) => s.id)).toEqual(['src', 'b1', 'b2'])
    expect(groups[0]?.index).toBe(0)
  })

  it('shows nothing under a message nobody branched from', () => {
    expect(versionGroups([source, b1], source, 'u1', false)).toEqual([])
  })

  it('places a branch among its siblings under its first message after the marker only', () => {
    const sessions = [source, b1, b2]
    expect(versionGroups(sessions, b2, 'new', true).map((g) => [g.siblings.map((s) => s.id), g.index])).toEqual([[['src', 'b1', 'b2'], 2]])
    expect(versionGroups(sessions, b2, 'new', false)).toEqual([])
  })

  it('keeps the branches as versions when the source was deleted, and drops a lone one', () => {
    expect(versionGroups([b1, b2], b1, 'new', true)[0]?.siblings.map((s) => s.id)).toEqual(['b1', 'b2'])
    expect(versionGroups([b1], b1, 'new', true)).toEqual([])
  })
})

describe('file counts', () => {
  it('counts every change and the ones not listed', () => {
    expect(changeCount({ added: ['a'], modified: ['b', 'c'], deleted: ['d'], more: 5 })).toBe(9)
    expect(filesChange(1)).toBe('1 file changes')
    expect(filesChange(3)).toBe('3 files change')
  })
})

describe('draft', () => {
  it('hands a draft out once, and does not keep an empty one', () => {
    setDraft('s1', 'hello')
    expect(peekDraft('s1')).toBe('hello')
    expect(takeDraft('s1')).toBe('hello')
    expect(takeDraft('s1')).toBeUndefined()
    setDraft('s2', 'x')
    setDraft('s2', '')
    expect(takeDraft('s2')).toBeUndefined()
  })
})

describe('message menu entries', () => {
  const deps = (): MenuDeps => ({
    sessions: [],
    commsEnabled: false,
    open: vi.fn(),
    rename: vi.fn(),
    copy: vi.fn(),
    stop: vi.fn(),
    remove: vi.fn(),
    ask: vi.fn(),
    message: vi.fn(),
    quote: vi.fn(),
    edit: vi.fn(),
    rewind: vi.fn(),
    retry: vi.fn(),
    importFrom: vi.fn(),
  })
  const items = (entries: ReturnType<typeof messageEntries>) => entries.filter((entry): entry is MenuItem => entry.kind === 'item')
  const byId = (entries: ReturnType<typeof messageEntries>, id: string) => items(entries).find((entry) => entry.id === id)

  it('offers Edit and Rewind on a user message and runs them with the message', () => {
    const d = deps()
    const entries = messageEntries({ kind: 'user', text: 'hi', user: { id: 'u2', snapshot: true } }, summary('a', 'A', 'idle'), d)
    expect(items(entries).map((entry) => entry.label)).toEqual(['Copy message', 'Quote in the composer', 'Edit message', 'Rewind to before this message'])
    byId(entries, 'edit')?.run?.()
    byId(entries, 'rewind')?.run?.()
    expect(d.edit).toHaveBeenCalledWith('u2')
    expect(d.rewind).toHaveBeenCalledWith({ id: 'u2', snapshot: true })
  })

  it('disables them with the reason while the session runs or when it is a sub-session', () => {
    const user = { id: 'u2', snapshot: false }
    expect(byId(messageEntries({ kind: 'user', text: 'hi', user }, summary('a', 'A', 'running'), deps()), 'edit')?.disabledReason).toBe(STOP_FIRST)
    expect(byId(messageEntries({ kind: 'user', text: 'hi', user }, summary('a', 'A', 'needs-permission'), deps()), 'rewind')?.disabledReason).toBe(STOP_FIRST)
    expect(byId(messageEntries({ kind: 'user', text: 'hi', user }, summary('a', 'A', 'idle', { parent: 'p' }), deps()), 'edit')?.disabledReason).toBe(SUB_SESSION)
  })

  it('offers Retry on the last reply, disabled when nothing started by the user can be retried', () => {
    const d = deps()
    const point = { userId: 'u2', snapshot: false, messageId: 'm2' }
    const entries = messageEntries({ kind: 'assistant', text: 'x', retry: point }, summary('a', 'A', 'idle'), d)
    expect(byId(entries, 'retry')?.disabledReason).toBeUndefined()
    byId(entries, 'retry')?.run?.()
    expect(d.retry).toHaveBeenCalledWith(point)
    expect(byId(messageEntries({ kind: 'assistant', text: 'x', retry: null }, summary('a', 'A', 'idle'), deps()), 'retry')?.disabledReason).toBe(NOTHING_TO_RETRY)
    expect(byId(messageEntries({ kind: 'assistant', text: 'x', retry: point }, summary('a', 'A', 'running'), deps()), 'retry')?.disabledReason).toBe(STOP_FIRST)
  })

  it('adds nothing to an assistant message that is not the last reply, or without a session', () => {
    expect(byId(messageEntries({ kind: 'assistant', text: 'x' }, summary('a', 'A', 'idle'), deps()), 'retry')).toBeUndefined()
    expect(byId(messageEntries({ kind: 'user', text: 'hi', user: { id: 'u', snapshot: false } }, null, deps()), 'edit')).toBeUndefined()
  })
})

describe('liveStatusOf', () => {
  const session = { id: 's', status: 'running' } as unknown as SessionView
  const idle = { synced: true, run: { state: 'idle' as const, stopReason: null }, permissions: [] }

  it('trusts the live conversation over the polled list: idle at once after a turn ends', () => {
    expect(liveStatusOf(session, idle)?.status).toBe('idle')
    expect(branchBlockedReason(liveStatusOf(session, idle) as SessionView)).toBeUndefined()
  })

  it('shows running before the list notices, and needs-permission when one waits', () => {
    const idleSession = { ...session, status: 'idle' } as SessionView
    const running = { synced: true, run: { state: 'running' as const, since: 'x' }, permissions: [] }
    expect(liveStatusOf(idleSession, running)?.status).toBe('running')
    expect(liveStatusOf(idleSession, { ...running, permissions: [{ requestId: 'r', title: '', options: [], toolCallId: null }] })?.status).toBe('needs-permission')
  })

  it('keeps the polled status before the conversation has synced, and null for no session', () => {
    expect(liveStatusOf(session, { ...idle, synced: false })).toBe(session)
    expect(liveStatusOf(null, idle)).toBeNull()
  })
})
