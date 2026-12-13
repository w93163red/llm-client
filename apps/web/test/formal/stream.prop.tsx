import { isDeepStrictEqual } from 'node:util'
import { act, renderHook } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Epoch, TranscriptEvent, formatCursor, resolveCursor } from '@mishu/protocol'
import { createHttpApi } from '../../src/api/client.ts'
import type { ReactNode } from 'react'
import { useChatConversation } from '../../src/conversation/use-chat-conversation.ts'
import type { ConversationView } from '../../src/conversation/items.ts'
import { ApiProvider } from '../../src/state/api-context.tsx'
import { tick } from '../chat-harness.ts'
import { BASE, fold } from './server-log.ts'

const RUNS = 1000

type SessionId = 's1' | 's2'

interface Frame {
  readonly event: 'message' | 'reset' | 'synced'
  readonly id?: string
  readonly data: string
}

type Command =
  | { readonly type: 'append'; readonly session: SessionId; readonly bodies: readonly Record<string, unknown>[] }
  | { readonly type: 'deliver'; readonly frames: number }
  | { readonly type: 'drop'; readonly repeatBoundary: boolean }
  | { readonly type: 'restart'; readonly unflushed: number }
  | { readonly type: 'hide' }
  | { readonly type: 'show' }
  | { readonly type: 'switch'; readonly session: SessionId | null }

const pick = <T,>(...values: T[]) => fc.constantFrom(...values)

const body: fc.Arbitrary<Record<string, unknown>> = fc.oneof(
  fc.record({ kind: pick('user'), id: fc.uuid(), text: pick('hi', 'go on'), images: fc.constant([]) }),
  fc.record({ kind: pick('assistant.delta', 'reasoning.delta'), messageId: pick('m1', 'm2'), text: pick('a', 'b') }),
  fc.record({ kind: pick('assistant'), messageId: pick('m1', 'm2'), text: pick('ab', 'final') }),
  fc.record({ kind: pick('tool.start'), toolCallId: pick('t1', 't2'), title: pick('Read'), toolKind: pick('read', 'execute') }),
  fc.record({ kind: pick('tool.update'), toolCallId: pick('t1', 't2'), status: pick('pending', 'in_progress', 'completed', 'failed'), content: fc.constant([]) }),
  fc.record({ kind: pick('tool.end'), toolCallId: pick('t1', 't2'), ok: fc.boolean(), output: pick('', 'out'), fullOutputLength: fc.constant(3), durationMs: fc.constant(5) }),
  fc.record({ kind: pick('permission.request'), requestId: pick('p1', 'p2'), title: pick('Edit?'), options: fc.constant([{ optionId: 'o1', name: 'Allow', kind: 'allow_once' }]) }),
  fc.record({ kind: pick('permission.resolved'), requestId: pick('p1', 'p2'), outcome: fc.constant({ outcome: 'cancelled' }) }),
  fc.record({ kind: pick('status'), status: pick({ state: 'running' }, { state: 'idle', stopReason: 'end_turn' }, { state: 'idle', stopReason: 'cancelled' }, { state: 'idle', stopReason: 'failed' }) }),
  fc.record({ kind: pick('plan'), entries: fc.constant([{ content: 'step', priority: 'high', status: 'pending' }]) }),
  fc.record({ kind: pick('title'), text: pick('One', 'Two') }),
  fc.record({ kind: pick('usage'), used: fc.nat({ max: 9 }), size: fc.constant(10) }),
  fc.record({ kind: pick('error'), message: pick('boom'), source: pick('agent', 'prompt') }),
)

const session = pick<SessionId>('s1', 's2')

const command: fc.Arbitrary<Command> = fc.oneof(
  { arbitrary: fc.record({ type: pick('append' as const), session, bodies: fc.array(body, { minLength: 1, maxLength: 4 }) }), weight: 4 },
  { arbitrary: fc.record({ type: pick('deliver' as const), frames: fc.integer({ min: 1, max: 8 }) }), weight: 4 },
  { arbitrary: fc.record({ type: pick('drop' as const), repeatBoundary: fc.boolean() }), weight: 3 },
  { arbitrary: fc.record({ type: pick('restart' as const), unflushed: fc.nat({ max: 3 }) }), weight: 1 },
  { arbitrary: fc.record({ type: pick('hide' as const) }), weight: 1 },
  { arbitrary: fc.record({ type: pick('show' as const) }), weight: 1 },
  { arbitrary: fc.record({ type: pick('switch' as const), session: fc.option(session, { nil: null }) }), weight: 1 },
)

function sessionOf(url: string): SessionId {
  const match = /\/api\/sessions\/(s[12])\/events(?:\?after=[0-9a-f.]+)?$/.exec(url)
  if (match?.[1] !== 's1' && match?.[1] !== 's2') throw new Error(`unexpected stream url ${url}`)
  return match[1]
}

function createWorld() {
  const logs: Record<SessionId, TranscriptEvent[]> = { s1: [], s2: [] }
  const lost: Record<SessionId, TranscriptEvent[][]> = { s1: [], s2: [] }
  const sources: FakeEventSource[] = []
  let epoch = Epoch.parse('00000000')
  let restarts = 0
  let resumeResets = 0

  function framesFor(id: SessionId, lastEventId: string, repeatBoundary: boolean): Frame[] {
    const log = logs[id]
    const lastSeq = log.at(-1)?.seq ?? 0
    let afterSeq = 0
    let reset: string | null = null
    if (lastEventId !== '') {
      const resolved = resolveCursor(lastEventId, epoch)
      if (resolved.kind === 'reset') reset = resolved.reason
      else if (resolved.afterSeq > lastSeq) reset = 'out-of-range'
      else afterSeq = resolved.afterSeq
    }
    if (reset !== null && lastEventId !== '') resumeResets++
    const from = repeatBoundary && reset === null ? afterSeq - 1 : afterSeq
    return [
      ...(reset === null ? [] : [{ event: 'reset' as const, data: JSON.stringify({ reason: reset }) }]),
      ...log.filter((event) => event.seq > from).map((event) => eventFrame(event)),
      { event: 'synced', data: JSON.stringify({ cursor: formatCursor({ epoch, seq: lastSeq }) }) },
    ]
  }

  function eventFrame(event: TranscriptEvent): Frame {
    return { event: 'message', id: formatCursor({ epoch, seq: event.seq }), data: JSON.stringify(event) }
  }

  class FakeEventSource {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSED = 2
    readyState: number = FakeEventSource.CONNECTING
    lastEventId = ''
    queue: Frame[] = []
    readonly url: string
    readonly session: SessionId
    readonly after: string
    readonly #listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>()

    constructor(url: string) {
      this.url = url
      this.session = sessionOf(url)
      this.after = new URL(url, 'http://mishu.test').searchParams.get('after') ?? ''
      this.queue = framesFor(this.session, this.after, false)
      sources.push(this)
    }

    addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
      this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener])
    }

    close(): void {
      this.readyState = FakeEventSource.CLOSED
      this.queue = []
    }

    reconnect(repeatBoundary: boolean): void {
      if (this.readyState === FakeEventSource.CLOSED) return
      this.queue = framesFor(this.session, this.lastEventId === '' ? this.after : this.lastEventId, repeatBoundary)
    }

    deliver(count: number): void {
      for (let i = 0; i < count; i++) {
        const frame = this.queue.shift()
        if (frame === undefined || this.readyState === FakeEventSource.CLOSED) return
        this.readyState = FakeEventSource.OPEN
        if (frame.id !== undefined) this.lastEventId = frame.id
        const message = new MessageEvent<string>(frame.event, { data: frame.data, lastEventId: this.lastEventId })
        for (const listener of this.#listeners.get(frame.event) ?? []) listener(message)
      }
    }
  }

  return {
    logs,
    lost,
    sources,
    FakeEventSource,
    resumeResets: () => resumeResets,
    restartCount: () => restarts,
    open: () => sources.filter((source) => source.readyState !== FakeEventSource.CLOSED),
    append(id: SessionId, bodies: readonly Record<string, unknown>[]) {
      for (const draft of bodies) {
        const event = TranscriptEvent.parse({ ...draft, seq: logs[id].length + 1, ts: new Date(BASE + logs[id].length * 1000).toISOString() })
        logs[id].push(event)
        for (const source of sources) {
          if (source.session === id && source.readyState !== FakeEventSource.CLOSED) source.queue.push(eventFrame(event))
        }
      }
    },
    restart(unflushed: number) {
      for (const id of ['s1', 's2'] as const) {
        if (unflushed === 0 || logs[id].length === 0) continue
        lost[id].push([...logs[id]])
        logs[id].splice(-unflushed)
      }
      restarts++
      epoch = Epoch.parse(restarts.toString(16).padStart(8, '0'))
      for (const source of sources) source.reconnect(false)
    },
  }
}

function view(state: ConversationView) {
  const { items, turnEnds, run, permissions, title, usage } = state
  return JSON.parse(JSON.stringify({ items, turnEnds, run, permissions, title, usage })) as unknown
}

function check(world: ReturnType<typeof createWorld>, state: ConversationView, current: SessionId | null, hidden: boolean, trail: readonly Command[]) {
  const story = `commands so far:\n${trail.map((c) => `  ${JSON.stringify(c)}`).join('\n')}`
  const open = world.open()
  if (hidden || current === null) expect(open.map((s) => s.url), `no stream may stay open; ${story}`).toEqual([])
  else expect(open.map((s) => s.session), `exactly one stream, for the shown session; ${story}`).toEqual([current])
  if (current === null) {
    expect(view(state), story).toEqual(view(fold([])))
    return
  }
  const versions = [world.logs[current], ...world.lost[current]]
  const matches = versions.some((log) => {
    if (state.lastSeq !== -1 && !log.some((e) => e.seq === state.lastSeq)) return false
    return isDeepStrictEqual(view(state), view(fold(log.filter((e) => e.seq <= state.lastSeq))))
  })
  expect(matches, `the view equals the transcript of ${current} applied once, in order, up to #${String(state.lastSeq)}; ${story}`).toBe(true)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('event stream lifecycle', () => {
  it('keeps at most one stream per view and shows each event once, in order, across reconnects, server restarts, bfcache and session switches', async () => {
    await fc.assert(
      fc.asyncProperty(fc.boolean(), fc.array(command, { maxLength: 30 }), async (strict, commands) => {
        const world = createWorld()
        vi.stubGlobal('EventSource', world.FakeEventSource)
        const api = createHttpApi()
        const page: { session: SessionId | null; hidden: boolean } = { session: 's1', hidden: false }
        const wrapper = ({ children }: { children: ReactNode }) => <ApiProvider api={api}>{children}</ApiProvider>
        const hook = renderHook(({ id }: { id: SessionId | null }) => useChatConversation(id), { wrapper, initialProps: { id: page.session }, reactStrictMode: strict })
        const trail: Command[] = []
        const run = async (c: Command) => {
          trail.push(c)
          const before = hook.result.current
          await act(async () => {
            switch (c.type) {
              case 'append':
                world.append(c.session, c.bodies)
                break
              case 'deliver':
                if (!page.hidden) for (const source of world.open()) source.deliver(c.frames)
                break
              case 'drop':
                for (const source of world.open()) source.reconnect(c.repeatBoundary)
                break
              case 'restart':
                world.restart(c.unflushed)
                break
              case 'hide':
                if (page.hidden) return
                page.hidden = true
                window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
                break
              case 'show':
                if (!page.hidden) return
                page.hidden = false
                window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
                break
              case 'switch':
                if (page.hidden) return
                page.session = c.session
                hook.rerender({ id: page.session })
                break
            }
            await tick()
          })
          if (c.type === 'show' && page.session !== null) expect(view(hook.result.current), `returning to the page keeps what was shown until the server says otherwise; ${trail.map((t) => JSON.stringify(t)).join('\n')}`).toEqual(view(before))
          check(world, hook.result.current, page.session, page.hidden, trail)
        }
        for (const c of commands) await run(c)
        await run({ type: 'show' })
        await run({ type: 'deliver', frames: 10_000 })
        const current = page.session
        if (current !== null) {
          expect(hook.result.current.lastSeq, 'caught up with the server').toBe(world.logs[current].at(-1)?.seq ?? -1)
          expect(hook.result.current.synced, 'synced after catching up').toBe(true)
          expect(view(hook.result.current), `the view equals the server's transcript; ${trail.map((c) => JSON.stringify(c)).join('\n')}`).toEqual(view(fold(world.logs[current])))
        }
        if (world.restartCount() === 0) expect(world.resumeResets(), 'a stream that resumed after a cursor was never reset while the server kept its epoch').toBe(0)
        hook.unmount()
        expect(world.open(), 'unmount closes the stream').toEqual([])
      }),
      { numRuns: RUNS },
    )
  })
})
