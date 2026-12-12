import { useEffect } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { useConversation } from '../src/state/useConversation.ts'
import { HIDDEN_GRACE_MS } from '../src/api/tab-visibility.ts'
import { eventStream, resetTabVisibility, setTabVisibility } from './fixtures.ts'

type Handlers = Parameters<Api['openEvents']>[1]
type Stream = {
  sessionId: string
  after: string | undefined
  closed: boolean
  emit: (event: TranscriptEvent, cursor?: string) => void
  reset: () => void
  sync: () => void
}

function fakeApi() {
  const streams: Stream[] = []
  const api = {
    openEvents(sessionId: string, handlers: Handlers, after?: string) {
      const stream: Stream = {
        sessionId,
        after,
        closed: false,
        emit: (event, cursor = `00000001.${String(event.seq)}`) => {
          handlers.onEvent(event)
          handlers.onCursor(cursor)
        },
        reset: () => { handlers.onReset() },
        sync: () => { handlers.onSynced() },
      }
      streams.push(stream)
      return () => {
        stream.closed = true
      }
    },
  } as unknown as Api
  return { api, streams }
}

const pageshow = (persisted: boolean) => new PageTransitionEvent('pageshow', { persisted })

describe('useConversation and the back/forward cache', () => {
  it('closes the stream on pagehide, reopens it on a persisted pageshow after the last cursor, and keeps the transcript', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result, unmount } = renderHook(() => useConversation(api, 's1'))
    act(() => {
      streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] }))
      streams[0]?.sync()
    })
    expect(result.current.blocks).toHaveLength(1)

    act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })) })
    expect(streams.map((s) => s.closed)).toEqual([true])

    act(() => { window.dispatchEvent(pageshow(false)) })
    expect(streams).toHaveLength(1)

    act(() => { window.dispatchEvent(pageshow(true)) })
    expect(streams.map((s) => [s.sessionId, s.closed, s.after])).toEqual([['s1', true, undefined], ['s1', false, '00000001.0']])
    expect(result.current.blocks).toHaveLength(1)

    unmount()
    expect(streams.map((s) => s.closed)).toEqual([true, true])
  })

  it('ignores the pageshow of a first load and never opens a second stream beside a live one', () => {
    const { api, streams } = fakeApi()
    renderHook(() => useConversation(api, 's1'))
    act(() => { window.dispatchEvent(pageshow(false)) })
    act(() => { window.dispatchEvent(pageshow(true)) })
    expect(streams).toHaveLength(1)
  })
})

describe('useConversation while the log replays', () => {
  afterEach(() => { vi.useRealTimers() })

  it('renders once when the whole log has arrived, not once per macrotask of the replay', () => {
    vi.useFakeTimers()
    const { api, streams } = fakeApi()
    const next = eventStream()
    let renders = 0
    const { result } = renderHook(() => { renders += 1; return useConversation(api, 's1') })
    const opened = renders
    act(() => {
      for (let i = 0; i < 50; i++) {
        streams[0]?.emit(next({ kind: 'user', id: `u${String(i)}`, text: 'hi', images: [] }))
        vi.advanceTimersByTime(1)
      }
    })
    expect(renders).toBe(opened)
    expect(result.current.blocks).toHaveLength(0)
    act(() => { streams[0]?.sync() })
    expect(result.current.blocks).toHaveLength(50)
    expect(renders - opened).toBe(1)
  })
})

describe('useConversation while the tab is hidden', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    resetTabVisibility()
    vi.useRealTimers()
  })

  it('closes the stream once the tab has been hidden for the grace period', () => {
    const { api, streams } = fakeApi()
    renderHook(() => useConversation(api, 's1'))
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1) })
    expect(streams.map((s) => s.closed)).toEqual([false])
    act(() => { vi.advanceTimersByTime(1) })
    expect(streams.map((s) => s.closed)).toEqual([true])
  })

  it('keeps the stream when the tab is visible again within the grace period', () => {
    const { api, streams } = fakeApi()
    renderHook(() => useConversation(api, 's1'))
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1) })
    act(() => { setTabVisibility('visible') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS * 3) })
    expect(streams.map((s) => s.closed)).toEqual([false])
  })

  const hideAndReturn = () => {
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS) })
    act(() => { setTabVisibility('visible') })
  }

  it('reopens the stream after the last cursor when the tab becomes visible, keeping the transcript and adding each new event once', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result } = renderHook(() => useConversation(api, 's1'))
    act(() => {
      streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] }))
      streams[0]?.emit(next({ kind: 'user', id: 'u2', text: 'again', images: [] }))
      streams[0]?.sync()
    })
    const before = result.current.blocks
    hideAndReturn()
    expect(streams.map((s) => [s.sessionId, s.closed, s.after])).toEqual([['s1', true, undefined], ['s1', false, '00000001.1']])
    expect(result.current.blocks).toBe(before)

    act(() => {
      streams[1]?.sync()
      streams[1]?.emit(next({ kind: 'user', id: 'u3', text: 'later', images: [] }))
    })
    expect(result.current.blocks).toHaveLength(3)
  })

  it('does not apply an event the server repeats at the boundary a second time', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result } = renderHook(() => useConversation(api, 's1'))
    const first = next({ kind: 'user', id: 'u1', text: 'hi', images: [] })
    act(() => { streams[0]?.emit(first) })
    hideAndReturn()
    act(() => { streams[1]?.emit(first) })
    expect(result.current.blocks).toHaveLength(1)
  })

  it('replaces the transcript, not duplicates it, when the server resets the stream on return (restarted while hidden)', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result } = renderHook(() => useConversation(api, 's1'))
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'old', images: [] })) })
    hideAndReturn()
    const fresh = eventStream()
    act(() => {
      streams[1]?.reset()
      streams[1]?.emit(fresh({ kind: 'user', id: 'n1', text: 'new', images: [] }), 'beefbeef.0')
      streams[1]?.sync()
    })
    expect(result.current.blocks).toMatchObject([{ type: 'user', text: 'new' }])

    hideAndReturn()
    expect(streams[2]?.after).toBe('beefbeef.0')
  })

  it('asks for a full replay again after a reset that left the log empty', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    renderHook(() => useConversation(api, 's1'))
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'old', images: [] })) })
    act(() => { streams[0]?.reset() })
    hideAndReturn()
    expect(streams[1]?.after).toBeUndefined()
  })

  it('opens a stream for another session from the start, not after the cursor of the first', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { rerender } = renderHook(({ id }) => useConversation(api, id), { initialProps: { id: 's1' } })
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })) })
    rerender({ id: 's2' })
    expect(streams.map((s) => [s.sessionId, s.after])).toEqual([['s1', undefined], ['s2', undefined]])
  })

  it('starts the grace period at mount when the tab is already hidden, and still opens the stream at once', () => {
    const { api, streams } = fakeApi()
    setTabVisibility('hidden')
    renderHook(() => useConversation(api, 's1'))
    expect(streams.map((s) => s.closed)).toEqual([false])
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS) })
    expect(streams.map((s) => s.closed)).toEqual([true])
  })

  it('leaves no timer or listener behind on unmount', () => {
    const { api, streams } = fakeApi()
    const { unmount } = renderHook(() => useConversation(api, 's1'))
    act(() => { setTabVisibility('hidden') })
    unmount()
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS * 2) })
    act(() => { setTabVisibility('visible') })
    expect(streams).toHaveLength(1)
  })
})

describe('useConversation when the session changes', () => {
  it('returns an empty, unsynced transcript on the first render for the new session, not the old one', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const seen: { id: string; blocks: number; synced: boolean }[] = []
    const { rerender } = renderHook(({ id }) => {
      const state = useConversation(api, id)
      useEffect(() => { seen.push({ id, blocks: state.blocks.length, synced: state.synced }) })
      return state
    }, { initialProps: { id: 's1' } })
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })) })
    act(() => { streams[0]?.reset() })
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })) })

    seen.length = 0
    rerender({ id: 's2' })

    expect(seen.filter((entry) => entry.id === 's2')).toEqual([{ id: 's2', blocks: 0, synced: false }])
  })
})

describe('useConversation when a session is shown again', () => {
  it('shows the transcript it kept at once and asks only for the events after it', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result, rerender } = renderHook(({ id }) => useConversation(api, id), { initialProps: { id: 's1' } })
    act(() => {
      streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] }))
      streams[0]?.emit(next({ kind: 'user', id: 'u2', text: 'again', images: [] }))
      streams[0]?.sync()
    })
    rerender({ id: 's2' })
    expect(result.current.blocks).toHaveLength(0)
    rerender({ id: 's1' })

    expect(result.current.blocks.map((block) => block.type === 'user' && block.id)).toEqual(['u1', 'u2'])
    expect(result.current.synced).toBe(true)
    expect(streams.map((s) => [s.sessionId, s.after])).toEqual([['s1', undefined], ['s2', undefined], ['s1', '00000001.1']])
  })

  it('replays from the start when the server answers the resume with a reset', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result, rerender } = renderHook(({ id }) => useConversation(api, id), { initialProps: { id: 's1' } })
    act(() => {
      streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'old', images: [] }))
      streams[0]?.sync()
    })
    rerender({ id: 's2' })
    rerender({ id: 's1' })
    act(() => { streams[2]?.reset() })
    expect(result.current.blocks).toHaveLength(0)
    expect(result.current.synced).toBe(false)
  })
})
