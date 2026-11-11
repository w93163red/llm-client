// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { useConversation } from '../src/state/useConversation.ts'
import { eventStream } from './fixtures.ts'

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
