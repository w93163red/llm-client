import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionId } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import { MessageQueue } from '../src/queue.ts'
import { buildTeams, callerAndChildren, depthOf, isDeliverable } from '../src/team.ts'
import { removeDir, tempDir } from './helpers.ts'

function view(id: string, parent: string | undefined, createdAt: string): SessionView {
  return {
    id: SessionId.parse(id),
    agent: 'fake',
    owner: 'u',
    cwd: '/w',
    extraDirs: [],
    appMode: 'default',
    config: {},
    title: id,
    titleLocked: false,
    started: false,
    unsent: [],
    gone: false,
    archivedAt: null,
    ...(parent === undefined ? {} : { parent: SessionId.parse(parent) }),
    createdAt,
    updatedAt: createdAt,
    status: 'idle',
    unseen: false,
  }
}

describe('buildTeams', () => {
  it('returns one tree per root that has children, children in creation order, and skips lone sessions', () => {
    const sessions = [
      view('lone', undefined, '2026-01-01T00:00:00.000Z'),
      view('root', undefined, '2026-01-01T00:00:01.000Z'),
      view('b', 'root', '2026-01-01T00:00:03.000Z'),
      view('a', 'root', '2026-01-01T00:00:02.000Z'),
      view('a1', 'a', '2026-01-01T00:00:04.000Z'),
    ]

    const teams = buildTeams(sessions)

    expect(teams.map((t) => t.id)).toEqual(['root'])
    expect(teams[0]?.children.map((c) => [c.id, c.depth, c.children.map((g) => [g.id, g.depth])])).toEqual([
      ['a', 1, [['a1', 2]]],
      ['b', 1, []],
    ])
  })
})

describe('depthOf and callerAndChildren', () => {
  const sessions = new Map(
    [view('r', undefined, 't'), view('c', 'r', 't'), view('g', 'c', 't')].map((s) => [s.id, s] as const),
  )

  it('counts the parent chain', () => {
    expect([depthOf(sessions, 'r'), depthOf(sessions, 'c'), depthOf(sessions, 'g'), depthOf(sessions, 'missing')]).toEqual([0, 1, 2, 0])
  })

  it('allows a session to address its parent and its children only', () => {
    const [r, c, g] = [sessions.get('r' as never), sessions.get('c' as never), sessions.get('g' as never)]
    if (!r || !c || !g) throw new Error('fixture')
    expect([callerAndChildren(c, r), callerAndChildren(r, c), callerAndChildren(g, r), callerAndChildren(r, g)]).toEqual([true, true, false, false])
  })
})

describe('MessageQueue', () => {
  const clock = () => '2026-01-01T00:00:00.000Z'
  const base = { from: SessionId.parse('a'), to: SessionId.parse('b'), kind: 'message' } as const
  let dir = ''
  const open = () => MessageQueue.open(join(dir, 'comms', 'messages.jsonl'), { clock, onProblem: () => undefined })

  beforeEach(async () => {
    dir = await tempDir()
  })
  afterEach(async () => {
    await removeDir(dir)
  })

  it('starts a message queued, or blocked when the receiver waits on the user, and re-evaluates on refresh', async () => {
    const queue = await open()
    await queue.enqueue({ ...base, text: '1' }, 'running')
    await queue.enqueue({ ...base, text: '2' }, 'needs-permission')
    expect(queue.list().map((m) => m.state)).toEqual(['queued', 'blocked'])

    queue.refresh('b', 'needs-permission')
    expect(queue.list().map((m) => m.state)).toEqual(['blocked', 'blocked'])
    queue.refresh('b', 'running')
    expect(queue.list().map((m) => m.state)).toEqual(['queued', 'queued'])
  })

  it('hands out the oldest waiting message and never a delivered or failed one', async () => {
    const queue = await open()
    const first = await queue.enqueue({ ...base, text: '1' }, 'idle')
    const second = await queue.enqueue({ ...base, text: '2' }, 'idle')
    const third = await queue.enqueue({ ...base, text: '3' }, 'idle')

    expect(queue.oldestWaiting('b')?.id).toBe(first?.id)
    queue.markDelivered(first?.id ?? '')
    await queue.markFailedDurably(second?.id ?? '', 'gone')
    expect(queue.oldestWaiting('b')?.id).toBe(third?.id)
    expect(queue.list().map((m) => [m.state, m.reason, m.deliveredAt])).toEqual([
      ['delivered', undefined, '2026-01-01T00:00:00.000Z'],
      ['failed', 'gone', undefined],
      ['queued', undefined, undefined],
    ])
    expect(queue.list('zzz')).toEqual([])
  })
})

describe('isDeliverable', () => {
  it('is false only while the receiver runs or waits for the user', () => {
    expect((['idle', 'failed', 'closed', 'running', 'needs-permission'] as const).map(isDeliverable)).toEqual([true, true, true, false, false])
  })
})
