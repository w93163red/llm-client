import { SessionId } from '@mishu/protocol'
import type { Session, TranscriptEvent } from '@mishu/protocol'
import { describe, expect, it } from 'vitest'
import { KEEP_PER_SESSION, RETAIN_DAYS, retainedSnapshots } from '../src/checkpoint-retention.ts'

const DAY_MS = 86_400_000
const NOW = Date.parse('2026-06-30T12:00:00.000Z')

function at(daysAgo: number): string {
  return new Date(NOW - daysAgo * DAY_MS).toISOString()
}

function session(id: string, fields: Partial<Session> = {}): Session {
  return { id: SessionId.parse(id), agent: 'fake', owner: 'me', cwd: '/work', extraDirs: [], appMode: 'default', config: {}, title: id, titleLocked: false, started: true, unsent: [], gone: false, unseen: false, archivedAt: null, createdAt: at(100), updatedAt: at(100), ...fields }
}

function id(n: number): string {
  return n.toString(16).padStart(40, '0')
}

function checkpoint(seq: number, snapshot: string | null, daysAgo: number, carried = false): TranscriptEvent {
  return { seq, ts: at(daysAgo), kind: 'checkpoint', userId: `u${String(seq)}`, snapshot, ...(carried ? { carried: true as const } : {}) }
}

function user(seq: number, daysAgo: number): TranscriptEvent {
  return { seq, ts: at(daysAgo), kind: 'user', id: `u${String(seq)}`, text: 'hi', images: [] }
}

function branchMarker(seq: number, daysAgo: number): TranscriptEvent {
  return { seq, ts: at(daysAgo), kind: 'branch', from: 'src', fromTitle: 'src', beforeUserId: 'u1', context: 'replayed', filesRestored: true }
}

describe('retainedSnapshots', () => {
  it('keeps the snapshots of a session that was used recently', () => {
    const events = [user(1, 2), checkpoint(2, id(1), 2), user(3, 1), checkpoint(4, id(2), 1)]
    const kept = retainedSnapshots([{ session: session('a'), events }], NOW)
    expect([...kept.snapshots].sort()).toEqual([id(1), id(2)])
    expect([...kept.sessions]).toEqual(['a'])
  })

  it('drops every snapshot of a session whose last activity is older than the retention days', () => {
    const events = [checkpoint(1, id(1), RETAIN_DAYS + 1), user(2, RETAIN_DAYS + 1)]
    const kept = retainedSnapshots([{ session: session('a'), events }], NOW)
    expect(kept.snapshots.size).toBe(0)
    expect(kept.sessions.size).toBe(0)
  })

  it('counts the age from the last activity of any kind, not from the first snapshot', () => {
    const events = [checkpoint(1, id(1), RETAIN_DAYS + 20), { seq: 2, ts: at(1), kind: 'title' as const, text: 'renamed' }]
    expect(retainedSnapshots([{ session: session('a'), events }], NOW).snapshots.has(id(1))).toBe(true)
  })

  it('keeps only the newest snapshots of a session', () => {
    const events = Array.from({ length: KEEP_PER_SESSION + 5 }, (_, n) => checkpoint(n, id(n + 1), 1))
    const kept = retainedSnapshots([{ session: session('a'), events }], NOW)
    expect(kept.snapshots.size).toBe(KEEP_PER_SESSION)
    expect(kept.snapshots.has(id(5))).toBe(false)
    expect(kept.snapshots.has(id(6))).toBe(true)
    expect(kept.snapshots.has(id(KEEP_PER_SESSION + 5))).toBe(true)
  })

  it('skips an archived session and a checkpoint that holds no snapshot', () => {
    const events = [checkpoint(1, id(1), 1), checkpoint(2, null, 1)]
    expect(retainedSnapshots([{ session: session('a', { archivedAt: at(1) }), events }], NOW).snapshots.size).toBe(0)
    expect([...retainedSnapshots([{ session: session('a'), events }], NOW).snapshots]).toEqual([id(1)])
  })

  it('keeps a snapshot that a branch reached through the carried events of its source', () => {
    const source = { session: session('src', { archivedAt: at(1) }), events: [checkpoint(1, id(1), 3)] }
    const branch = { session: session('b'), events: [checkpoint(1, id(1), 3, true), branchMarker(2, 1)] }
    expect([...retainedSnapshots([source, branch], NOW).snapshots]).toEqual([id(1)])
  })

  it('keeps the undo point of a branch until the session moves on, even when the session is old', () => {
    const old = RETAIN_DAYS + 5
    const waiting = { session: session('b', { branch: { from: SessionId.parse('src'), beforeUserId: 'u1', context: 'replayed', replayPending: true, filesRestored: true, undoSnapshot: id(9) } }), events: [branchMarker(1, old)] }
    expect([...retainedSnapshots([waiting], NOW).snapshots]).toEqual([id(9)])
    const moved = { ...waiting, events: [branchMarker(1, old), user(2, old)] }
    expect(retainedSnapshots([moved], NOW).snapshots.size).toBe(0)
    const archived = { session: { ...waiting.session, archivedAt: at(1) }, events: waiting.events }
    expect(retainedSnapshots([archived], NOW).snapshots.size).toBe(0)
  })
})
