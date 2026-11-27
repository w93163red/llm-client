import type { TranscriptEvent } from '@mishu/protocol'
import { describe, expect, it } from 'vitest'
import type { EventStreamHandlers } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { MockClock } from '../src/api/mock.ts'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'

function manualClock(start: number) {
  let now = start
  const queue: { at: number; task: () => void }[] = []
  const clock: MockClock = {
    now: () => now,
    later: (ms, task) => {
      queue.push({ at: now + ms, task })
    },
  }
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      queue.sort((a, b) => a.at - b.at)
      const next = queue[0]
      if (next === undefined || next.at > end) break
      queue.shift()
      now = next.at
      next.task()
    }
    now = end
  }
  return { clock, advance }
}

function watch(api: ReturnType<typeof createMockApi>, id: string, after?: string) {
  let cursor: string | undefined
  let resets = 0
  let state: ConversationState = initialConversation
  const events: TranscriptEvent[] = []
  const handlers: EventStreamHandlers = {
    onEvent: (event) => {
      events.push(event)
      state = conversationReducer(state, { type: 'event', event })
    },
    onReset: () => { resets++ },
    onSynced: () => {
      state = conversationReducer(state, { type: 'synced' })
    },
    onCursor: (next) => { cursor = next },
    onProblem: () => undefined,
  }
  const close = api.openEvents(id, handlers, after)
  return { state: () => state, events, close, cursor: () => cursor, resets: () => resets }
}

const START = Date.parse('2026-11-10T12:00:00.000Z')

describe('mock backend', () => {
  it('lists the scripted sessions with their live status', async () => {
    const { clock } = manualClock(START)
    const sessions = await createMockApi(clock).listSessions()
    const byTitle = Object.fromEntries(sessions.map((s) => [s.title, s]))
    expect(byTitle['Fix flaky retry test']?.status).toBe('running')
    expect(byTitle['Add request tracing hooks']?.status).toBe('needs-permission')
    expect(byTitle['Review the retry patch']).toMatchObject({ agent: 'codex', parent: 's-fix-flaky', status: 'running' })
    expect(byTitle['Find other real-timer tests']).toMatchObject({ agent: 'opencode', status: 'idle', unseen: true })
    expect(byTitle['Reproduce in the CI image']).toMatchObject({ agent: 'codex', status: 'failed', unseen: true })
    expect(sessions.filter((s) => s.parent === 's-fix-flaky')).toHaveLength(3)
  })

  it('deletes an idle session, and refuses a running one with the 409 text of the real server', async () => {
    const { clock } = manualClock(START)
    const api = createMockApi(clock)
    await api.deleteSession('s-jitter')
    expect((await api.listSessions()).some((session) => session.id === 's-jitter')).toBe(false)
    await expect(api.deleteSession('s-fix-flaky')).rejects.toMatchObject({ status: 409, message: 'stop the session before deleting it' })
    expect((await api.listSessions()).some((session) => session.id === 's-fix-flaky')).toBe(true)
  })

  it('replays history then reports synced, with the approval pending for the permission session', () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const view = watch(api, 's-tracing')
    advance(1)
    expect(view.state().synced).toBe(true)
    expect(view.state().permissions.map((p) => p.requestId)).toEqual(['perm-1'])
  })

  it('resumes after a cursor with only the newer events, and replays from a cursor it does not know after a reset', () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const first = watch(api, 's-tracing')
    advance(1)
    const cursor = first.cursor()
    expect(cursor).toMatch(/^00000000\.[0-9]+$/)
    first.close()

    const resumed = watch(api, 's-tracing', cursor)
    advance(1)
    expect(resumed.events).toEqual([])
    expect(resumed.resets()).toBe(0)
    expect(resumed.state().synced).toBe(true)
    resumed.close()

    const stale = watch(api, 's-tracing', 'deadbeef.3')
    advance(1)
    expect(stale.resets()).toBe(1)
    expect(stale.events).toEqual(first.events)
  })

  it('applies an Allow once answer: the approval clears and the run finishes idle', async () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const view = watch(api, 's-tracing')
    advance(1)
    await api.answerPermission('s-tracing', { requestId: 'perm-1', kind: 'allow_once' })
    advance(10_000)
    expect(view.state().permissions).toEqual([])
    expect(view.state().run).toEqual({ state: 'idle', stopReason: 'end_turn' })
    const reply = view.state().blocks.findLast((block) => block.type === 'assistant')
    expect(reply).toMatchObject({ streaming: false, text: expect.stringContaining('Applied the edit') as unknown })
    expect((await api.listSessions()).find((s) => s.id === 's-tracing')?.status).toBe('idle')
  })

  it('streams a reply to a prompt on a new session', async () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const created = await api.createSession({ agent: 'claude', cwd: '/Users/demo/code/relay-sdk' })
    const view = watch(api, created.id)
    advance(1)
    await api.prompt(created.id, 'say hi')
    expect(view.state().run.state).toBe('running')
    advance(10_000)
    const blocks = view.state().blocks
    expect(blocks.map((block) => block.type)).toEqual(['user', 'tool', 'assistant'])
    expect(blocks[2]).toMatchObject({
      streaming: false,
      text: 'You asked: "say hi". This is a scripted reply from the mock backend, streamed word by word.',
    })
    expect(view.state().title).toBe('say hi')
  })

  it('ends a failing prompt with an error and an idle status whose outcome is failed, not cancelled', async () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const created = await api.createSession({ agent: 'claude', cwd: '/Users/demo/code/relay-sdk' })
    const view = watch(api, created.id)
    advance(1)
    await api.prompt(created.id, 'please fail')
    advance(10_000)
    expect(view.state().run).toEqual({ state: 'idle', stopReason: 'failed' })
    expect(view.state().blocks.map((block) => block.type)).toEqual(['user', 'error'])
    expect((await api.listSessions()).find((s) => s.id === created.id)?.status).toBe('failed')
  })

  it('resolves the pending request as cancelled when Stop is pressed, so the card goes away', async () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const view = watch(api, 's-tracing')
    advance(1)
    expect(view.state().permissions).toHaveLength(1)
    await api.cancel('s-tracing')
    expect(view.state().permissions).toEqual([])
    expect(view.events.some((event) => event.kind === 'permission.resolved' && event.outcome.outcome === 'cancelled')).toBe(true)
    expect(view.state().run).toEqual({ state: 'idle', stopReason: 'cancelled' })
    expect((await api.listSessions()).find((s) => s.id === 's-tracing')?.status).toBe('idle')
  })

  it('clears the unseen flag when the session is marked seen', async () => {
    const { clock } = manualClock(START)
    const api = createMockApi(clock)
    await api.markSeen('s-timers')
    expect((await api.listSessions()).find((s) => s.id === 's-timers')?.unseen).toBe(false)
  })

  it('carries an uploaded PDF and the mentions of a prompt into the user event, under the name the user gave', async () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const created = await api.createSession({ agent: 'claude', cwd: '/Users/demo/code/relay-sdk' })
    const view = watch(api, created.id)
    advance(1)
    const stored = await api.uploadAttachment(new Blob(['%PDF-1.7'], { type: 'application/pdf' }))
    expect(stored).toMatchObject({ mimeType: 'application/pdf', bytes: 8 })
    await api.prompt(created.id, 'read @docs/design.md', { images: [], files: [{ id: stored.id, name: 'paper.pdf' }], mentions: ['docs/design.md'] })
    expect(view.events.findLast((event) => event.kind === 'user')).toMatchObject({
      files: [{ id: stored.id, mimeType: 'application/pdf', bytes: 8, name: 'paper.pdf' }],
      mentions: ['docs/design.md'],
    })
  })

  it('lists files of a small tree best match first, with nothing a git ignore would hide', async () => {
    const api = createMockApi()
    const all = (await api.listFiles('/Users/demo/code/relay-sdk', '')).files
    expect(all).toContain('docs/guide.pdf')
    expect(all.some((path) => path.includes('node_modules') || path.startsWith('.git/'))).toBe(false)
    expect((await api.listFiles('/Users/demo/code/relay-sdk', 'retry')).files).toEqual(['packages/client/src/retry.ts', 'packages/client/test/retry.test.ts'])
    expect((await api.listFiles('/Users/demo/code/relay-sdk', 'zzzz')).files).toEqual([])
  })

  it('announces commands on a new session and answers them for an agent with no session', async () => {
    const { clock, advance } = manualClock(START)
    const api = createMockApi(clock)
    const created = await api.createSession({ agent: 'claude', cwd: '/Users/demo/code/relay-sdk' })
    const view = watch(api, created.id)
    advance(1)
    const names = (await api.agentCommands('codex')).map((command) => command.name)
    expect(names).toContain('review')
    expect(view.state().commands.map((command) => command.name)).toEqual(names)
  })
})

describe('the mock model route', () => {
  it('answers the model list of an agent that has sessions and null for one that has none, and starts a new session on the model asked for', async () => {
    const api = createMockApi()
    expect(await api.agentModel('codex')).toBeNull()
    expect(await api.agentModel('claude')).toMatchObject({ category: 'model', currentValue: 'claude-opus-5-5' })

    const created = await api.createSession({ agent: 'claude', cwd: '/Users/demo/code/relay-sdk', model: 'claude-sonnet-5' })

    expect(created.configOptions?.find((option) => option.category === 'model')?.currentValue).toBe('claude-sonnet-5')
  })
})
