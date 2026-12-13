import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HIDDEN_GRACE_MS } from '../src/api/tab-visibility.ts'
import { SessionChat } from '../src/chat/session-chat.ts'
import { fakeServer, logOf } from './chat-harness.ts'
import { resetTabVisibility, setTabVisibility } from './fixtures.ts'

const opened: SessionChat[] = []

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  for (const session of opened.splice(0)) session.dispose()
  resetTabVisibility()
  vi.useRealTimers()
})

function open() {
  const server = fakeServer()
  const session = new SessionChat(server.api, 's1')
  session.retain()
  opened.push(session)
  return { server, session }
}

describe('the session stream of a Chat while the tab is hidden', () => {
  it('closes the stream once the tab has been hidden for the grace period', () => {
    const { server } = open()
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1) })
    expect(server.closes()).toBe(0)
    act(() => { vi.advanceTimersByTime(1) })
    expect(server.closes()).toBe(1)
  })

  it('keeps the stream when the tab is visible again within the grace period', () => {
    const { server } = open()
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1) })
    act(() => { setTabVisibility('visible') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS * 3) })
    expect(server.closes()).toBe(0)
    expect(server.opened).toEqual([undefined])
  })

  it('reopens the stream after the last cursor when the tab is visible again, and keeps the messages', async () => {
    const { server, session } = open()
    server.cursor('epoch1.0')
    const replayed = server.replay(logOf([{ kind: 'user', id: 'u1', text: 'hello', images: [] }]))
    await vi.advanceTimersByTimeAsync(1)
    await replayed
    act(() => { setTabVisibility('hidden') })
    act(() => { vi.advanceTimersByTime(HIDDEN_GRACE_MS) })
    expect(server.closes()).toBe(1)
    act(() => { setTabVisibility('visible') })
    expect(server.opened).toEqual([undefined, 'epoch1.0'])
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u1'])
  })
})

describe('the session stream of a Chat and the back/forward cache', () => {
  it('closes on pagehide and reopens after the last cursor on a persisted pageshow, keeping the messages', async () => {
    const { server, session } = open()
    server.cursor('epoch1.0')
    const replayed = server.replay(logOf([{ kind: 'user', id: 'u1', text: 'hi', images: [] }]))
    await vi.advanceTimersByTimeAsync(1)
    await replayed
    act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })) })
    expect(server.closes()).toBe(1)
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })) })
    expect(server.opened).toEqual([undefined])
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) })
    expect(server.opened).toEqual([undefined, 'epoch1.0'])
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u1'])
  })

  it('opens no second stream beside a live one when the page shows again', () => {
    const { server } = open()
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) })
    expect(server.opened).toEqual([undefined])
  })
})
