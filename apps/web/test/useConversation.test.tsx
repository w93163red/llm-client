import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { useConversation } from '../src/state/useConversation.ts'
import { HIDDEN_GRACE_MS } from '../src/api/tab-visibility.ts'
import { eventStream, resetTabVisibility, setTabVisibility } from './fixtures.ts'

type Handlers = Parameters<Api['openEvents']>[1]
type Stream = { sessionId: string; closed: boolean; emit: (event: TranscriptEvent) => void }

function fakeApi() {
  const streams: Stream[] = []
  const api = {
    openEvents(sessionId: string, handlers: Handlers) {
      const stream = { sessionId, closed: false, emit: (event: TranscriptEvent) => { handlers.onEvent(event) } }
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
  it('closes the stream on pagehide, reopens it on a persisted pageshow, and starts the replay from an empty transcript', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result, unmount } = renderHook(() => useConversation(api, 's1'))
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })) })
    expect(result.current.blocks).toHaveLength(1)

    act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })) })
    expect(streams.map((s) => s.closed)).toEqual([true])

    act(() => { window.dispatchEvent(pageshow(false)) })
    expect(streams).toHaveLength(1)

    act(() => { window.dispatchEvent(pageshow(true)) })
    expect(streams.map((s) => [s.sessionId, s.closed])).toEqual([['s1', true], ['s1', false]])
    expect(result.current.blocks).toHaveLength(0)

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

  it('reopens the stream when the tab becomes visible after it was closed, starting from an empty transcript', () => {
    const { api, streams } = fakeApi()
    const next = eventStream()
    const { result } = renderHook(() => useConversation(api, 's1'))
    act(() => { streams[0]?.emit(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })) })
    expect(result.current.blocks).toHaveLength(1)
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS) })
    act(() => { setTabVisibility('visible') })
    expect(streams.map((s) => [s.sessionId, s.closed])).toEqual([['s1', true], ['s1', false]])
    expect(result.current.blocks).toHaveLength(0)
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
