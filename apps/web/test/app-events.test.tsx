import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createAppEvents, RECONNECT_MS } from '../src/api/app-events.ts'
import { HIDDEN_GRACE_MS } from '../src/api/tab-visibility.ts'
import { resetTabVisibility, setTabVisibility } from './fixtures.ts'

class Source {
  static all: Source[] = []
  readonly CLOSED = 2
  readyState = 0
  closed = false
  readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>()

  constructor() {
    Source.all.push(this)
  }

  addEventListener(name: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener])
  }

  emit(name: string, data = '') {
    for (const listener of this.listeners.get(name) ?? []) listener(new MessageEvent(name, { data }))
  }

  close() {
    this.closed = true
    this.readyState = 2
  }
}

const Count = z.object({ n: z.number() })
const handlers = () => {
  const seen: string[] = []
  return { seen, onState: (value: { n: number }) => seen.push(`n${String(value.n)}`), onProblem: (message: string) => seen.push(`problem:${message}`) }
}
const stops: (() => void)[] = []
const track = (stop: () => void) => {
  stops.push(stop)
  return stop
}
const hub = () => createAppEvents(['count', 'other'], () => new Source() as unknown as EventSource)

beforeEach(() => {
  Source.all = []
  vi.useFakeTimers()
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  resetTabVisibility()
  vi.useRealTimers()
})

describe('the app event hub', () => {
  it('replays the last frame of a topic to a watcher that arrives later, without a second connection', async () => {
    const events = hub()
    const first = handlers()
    track(events.watch('count', Count, first))
    Source.all[0]?.emit('count', '{"n":1}')
    const late = handlers()
    track(events.watch('count', Count, late))
    await vi.advanceTimersByTimeAsync(0)
    expect(Source.all).toHaveLength(1)
    expect(late.seen).toEqual(['n1'])
  })

  it('delivers the frame a topic got when the connection opened to a watcher that subscribes to that topic later', async () => {
    const events = hub()
    const first = handlers()
    track(events.watch('count', Count, first))
    Source.all[0]?.emit('other', '{"n":5}')
    const late = handlers()
    track(events.watch('other', Count, late))
    await vi.advanceTimersByTimeAsync(0)
    expect(late.seen).toEqual(['n5'])
  })

  it('opens a new connection after the browser gave up on one, and the next frame is delivered', async () => {
    const events = hub()
    const watcher = handlers()
    track(events.watch('count', Count, watcher))
    const first = Source.all[0]
    if (first === undefined) throw new Error('no source')
    first.readyState = 2
    first.emit('error')
    expect(watcher.seen).toEqual(['problem:Mishu could not reach the server. Showing the last data.'])
    expect(Source.all).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(RECONNECT_MS)
    expect(Source.all).toHaveLength(2)
    Source.all[1]?.emit('count', '{"n":7}')
    expect(watcher.seen.at(-1)).toBe('n7')
  })

  it('leaves a connection the browser is retrying itself alone', async () => {
    const events = hub()
    track(events.watch('count', Count, handlers()))
    Source.all[0]?.emit('error')
    await vi.advanceTimersByTimeAsync(RECONNECT_MS * 3)
    expect(Source.all).toHaveLength(1)
  })

  it('closes the stream when the page goes into the back/forward cache, and opens a new one when it is restored', () => {
    const events = hub()
    const watcher = handlers()
    track(events.watch('count', Count, watcher))
    window.dispatchEvent(new Event('pagehide'))
    expect(Source.all[0]?.closed).toBe(true)
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
    expect(Source.all).toHaveLength(1)
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(Source.all).toHaveLength(2)
    Source.all[1]?.emit('count', '{"n":3}')
    expect(watcher.seen).toEqual(['n3'])
  })

  it('stops reconnecting when the last watcher leaves', async () => {
    const events = hub()
    const stop = track(events.watch('count', Count, handlers()))
    const first = Source.all[0]
    if (first === undefined) throw new Error('no source')
    first.readyState = 2
    first.emit('error')
    stop()
    await vi.advanceTimersByTimeAsync(RECONNECT_MS * 3)
    expect(Source.all).toHaveLength(1)
  })

  it('reports a frame its schema refuses, and keeps delivering the good ones', () => {
    const events = hub()
    const watcher = handlers()
    track(events.watch('count', Count, watcher))
    Source.all[0]?.emit('count', '{"n":"x"}')
    Source.all[0]?.emit('count', '{"n":2}')
    expect(watcher.seen).toEqual(['problem:The server sent data this client does not understand.', 'n2'])
  })

  describe('while the tab is hidden', () => {
    it('closes the stream once the tab has been hidden for the grace period', async () => {
      track(hub().watch('count', Count, handlers()))
      setTabVisibility('hidden')
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS - 1)
      expect(Source.all[0]?.closed).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(Source.all[0]?.closed).toBe(true)
    })

    it('keeps the stream when the tab is visible again within the grace period', async () => {
      track(hub().watch('count', Count, handlers()))
      setTabVisibility('hidden')
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS - 1)
      setTabVisibility('visible')
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS * 3)
      expect(Source.all).toHaveLength(1)
      expect(Source.all[0]?.closed).toBe(false)
    })

    it('opens a new stream when the tab becomes visible after the stream was closed, and delivers its frames', async () => {
      const watcher = handlers()
      track(hub().watch('count', Count, watcher))
      setTabVisibility('hidden')
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS)
      setTabVisibility('visible')
      expect(Source.all).toHaveLength(2)
      Source.all[1]?.emit('count', '{"n":4}')
      expect(watcher.seen).toEqual(['n4'])
    })

    it('starts the grace period at mount when the tab is already hidden, and still opens the stream at once', async () => {
      setTabVisibility('hidden')
      track(hub().watch('count', Count, handlers()))
      expect(Source.all).toHaveLength(1)
      expect(Source.all[0]?.closed).toBe(false)
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS)
      expect(Source.all[0]?.closed).toBe(true)
    })

    it('does not reconnect a released stream through the error timer', async () => {
      track(hub().watch('count', Count, handlers()))
      setTabVisibility('hidden')
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS)
      await vi.advanceTimersByTimeAsync(RECONNECT_MS * 3)
      expect(Source.all).toHaveLength(1)
    })

    it('stops watching visibility when the last watcher leaves', async () => {
      const stop = track(hub().watch('count', Count, handlers()))
      stop()
      setTabVisibility('hidden')
      await vi.advanceTimersByTimeAsync(HIDDEN_GRACE_MS)
      setTabVisibility('visible')
      expect(Source.all).toHaveLength(1)
    })
  })
})
