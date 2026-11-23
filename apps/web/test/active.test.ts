import { Session, SessionView } from '@mishu/protocol'
import { describe, expect, it } from 'vitest'
import type { LiveStatus } from '@mishu/protocol'
import { activeEntries, activeSessions, activeSubtitle } from '../src/sessions/active.ts'

const BASE = Date.parse('2026-11-10T12:00:00.000Z')

function session(
  id: string,
  status: LiveStatus,
  over: { unseen?: boolean; parent?: string; created?: number; updated?: number; archived?: boolean; agent?: string; cwd?: string } = {},
): SessionView {
  const iso = (offsetMin: number) => new Date(BASE + offsetMin * 60_000).toISOString()
  return SessionView.parse({
    ...Session.parse({
      id,
      agent: over.agent ?? 'claude',
      owner: 'local',
      cwd: over.cwd ?? '/Users/demo/code/relay-sdk',
      extraDirs: [],
      appMode: 'code',
      config: {},
      title: `Title of ${id}`,
      titleLocked: true,
      started: true,
      unseen: over.unseen ?? false,
      unsent: [],
      gone: false,
      archivedAt: over.archived === true ? iso(0) : null,
      ...(over.parent === undefined ? {} : { parent: over.parent }),
      createdAt: iso(over.created ?? 0),
      updatedAt: iso(over.updated ?? 0),
    }),
    status,
  })
}

describe('activeSessions', () => {
  it('lists needs-you first, then running, then unseen finished work', () => {
    const sessions = [
      session('done-unseen', 'idle', { unseen: true, updated: 5 }),
      session('running', 'running', { created: 1 }),
      session('failed-unseen', 'failed', { unseen: true, updated: 9 }),
      session('needs', 'needs-permission'),
    ]
    expect(activeSessions(sessions).map((s) => s.id)).toEqual(['needs', 'running', 'failed-unseen', 'done-unseen'])
  })

  it('leaves out seen idle, closed, and archived sessions', () => {
    const sessions = [
      session('seen-idle', 'idle'),
      session('seen-failed', 'failed'),
      session('closed', 'closed', { unseen: true }),
      session('archived-running', 'running', { archived: true }),
      session('running', 'running'),
    ]
    expect(activeSessions(sessions).map((s) => s.id)).toEqual(['running'])
  })

  it('keeps running sessions in creation order so a streaming row does not jump', () => {
    const sessions = [
      session('newer', 'running', { created: 10, updated: 50 }),
      session('older', 'running', { created: 2, updated: 1 }),
    ]
    expect(activeSessions(sessions).map((s) => s.id)).toEqual(['older', 'newer'])
  })

  it('puts the longest-waiting approval first and the latest finished work first', () => {
    const sessions = [
      session('wait-new', 'needs-permission', { updated: 8 }),
      session('wait-old', 'needs-permission', { updated: 2 }),
      session('fin-old', 'idle', { unseen: true, updated: 3 }),
      session('fin-new', 'idle', { unseen: true, updated: 7 }),
    ]
    expect(activeSessions(sessions).map((s) => s.id)).toEqual(['wait-old', 'wait-new', 'fin-new', 'fin-old'])
  })
})

describe('activeSubtitle', () => {
  it('names the parent title for a child session and the folder for a root session', () => {
    const parent = session('p', 'running')
    const child = session('c', 'running', { parent: 'p', agent: 'codex' })
    const root = session('r', 'running', { cwd: '/Users/demo/code/docs-site' })
    const all = [parent, child, root]
    expect(activeSubtitle(child, all)).toBe('Codex, from Title of p')
    expect(activeSubtitle(root, all)).toBe('Claude Code, docs-site')
  })

  it('falls back to the folder when the parent is not in the list', () => {
    const orphan = session('o', 'running', { parent: 'gone', agent: 'opencode' })
    expect(activeSubtitle(orphan, [orphan])).toBe('OpenCode, relay-sdk')
  })
})

describe('activeEntries', () => {
  it('puts a child under its parent, keeps the working child shown and folds the finished ones', () => {
    const sessions = [
      session('run', 'running'),
      session('a', 'running', { parent: 'run', created: 1 }),
      session('b', 'idle', { parent: 'run', unseen: true, updated: 2 }),
      session('c', 'idle', { parent: 'run', unseen: true, updated: 3 }),
      session('d', 'idle', { parent: 'run' }),
    ]
    const [entry, ...rest] = activeEntries(sessions)
    expect(rest).toEqual([])
    expect(entry?.root.id).toBe('run')
    expect(entry?.shown.map((s) => s.id)).toEqual(['a'])
    expect(entry?.folded.map((s) => s.id)).toEqual(['c', 'b'])
    expect(entry?.descendants).toBe(4)
  })

  it('walks a grandchild up to the root and lists the root when only a descendant is active', () => {
    const sessions = [
      session('root', 'idle'),
      session('mid', 'idle', { parent: 'root' }),
      session('leaf', 'needs-permission', { parent: 'mid' }),
    ]
    const [entry] = activeEntries(sessions)
    expect(entry?.root.id).toBe('root')
    expect(entry?.lead.id).toBe('leaf')
    expect(entry?.group).toBe('needs-you')
    expect(entry?.shown.map((s) => s.id)).toEqual(['leaf'])
    expect(entry?.descendants).toBe(2)
  })

  it('orders entries by their most urgent member', () => {
    const sessions = [
      session('quiet', 'running', { created: 1 }),
      session('busy', 'idle'),
      session('busy-kid', 'needs-permission', { parent: 'busy' }),
    ]
    expect(activeEntries(sessions).map((e) => e.root.id)).toEqual(['busy', 'quiet'])
  })

  it('treats a child whose parent is not in the list as a root', () => {
    const orphan = session('o', 'running', { parent: 'gone' })
    expect(activeEntries([orphan]).map((e) => e.root.id)).toEqual(['o'])
  })
})
