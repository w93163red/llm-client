import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Conversation } from '../src/components/Conversation.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { segmentBlocks } from '../src/conversation/work.ts'
import { LOAD_STEP, segmentIndexOf, WINDOW_SEGMENTS, windowStart } from '../src/conversation/window.ts'
import { rememberPlace } from '../src/lib/scroll-place.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, summary } from './fixtures.ts'
import { chatApi, replayed } from './conversation-harness.tsx'
import { newTargetsStartNear, scrolledTo } from './intersection-observer.ts'

const COUNT = 150

function session(): ConversationState {
  const next = eventStream()
  let state = initialConversation
  for (let i = 0; i < COUNT; i++) {
    state = conversationReducer(state, { type: 'event', event: next({ kind: 'user', id: `u${String(i)}`, text: `message ${String(i)}`, images: [] }) })
  }
  return conversationReducer(state, { type: 'synced' })
}

const props = { agent: 'claude', onOpenShells: () => undefined, onOpenSubagent: () => undefined } as const
const anchors = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-anchor]')].map((element) => element.dataset['anchor'])

beforeEach(() => {
  newTargetsStartNear(false)
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => undefined })
})

afterEach(() => {
  cleanup()
  newTargetsStartNear(true)
})

describe('the transcript window', () => {
  const state = session()
  const segments = segmentBlocks(state.blocks)

  it('starts at the last WINDOW_SEGMENTS segments, and earlier when a wanted anchor sits above them', () => {
    expect(windowStart(segments, [])).toBe(COUNT - WINDOW_SEGMENTS)
    expect(windowStart(segments, ['user:u120'])).toBe(COUNT - WINDOW_SEGMENTS)
    expect(windowStart(segments, ['user:u20'])).toBe(10)
    expect(windowStart(segments, ['user:nowhere'])).toBe(COUNT - WINDOW_SEGMENTS)
    expect(segmentIndexOf(segments, 'user:u7')).toBe(7)
  })

  it('mounts only the last segments of a long session and loads earlier ones on demand', () => {
    const { container } = render(<Transcript {...props} state={state} sessionId="window-a" />)
    expect(anchors(container)).toHaveLength(WINDOW_SEGMENTS)
    expect(anchors(container)[0]).toBe(`user:u${String(COUNT - WINDOW_SEGMENTS)}`)
    fireEvent.click(screen.getByTestId('load-earlier'))
    expect(anchors(container)).toHaveLength(WINDOW_SEGMENTS + LOAD_STEP)
    expect(anchors(container)[0]).toBe(`user:u${String(COUNT - WINDOW_SEGMENTS - LOAD_STEP)}`)
  })

  it('loads earlier segments by itself when the top of the window scrolls near', () => {
    const { container } = render(<Transcript {...props} state={state} sessionId="window-e" />)
    act(() => { scrolledTo(screen.getByTestId('load-earlier').parentElement as Element, true) })
    expect(anchors(container)).toHaveLength(WINDOW_SEGMENTS + LOAD_STEP)
  })

  it('has no load control when the whole session fits the window', () => {
    const short = conversationReducer(conversationReducer(initialConversation, { type: 'event', event: eventStream()({ kind: 'user', id: 'only', text: 'hi', images: [] }) }), { type: 'synced' })
    render(<Transcript {...props} state={short} sessionId="window-b" />)
    expect(screen.queryByTestId('load-earlier')).toBeNull()
  })

  it('mounts the message a session was left at when it sits above the window', () => {
    rememberPlace('window-c', { kind: 'anchor', anchor: 'user:u30', offset: 12 })
    const { container } = render(<Transcript {...props} state={state} sessionId="window-c" />)
    expect(anchors(container)).toContain('user:u30')
    expect(anchors(container)[0]).toBe('user:u20')
  })

  it('mounts the message a search jumped to when it sits above the window', () => {
    const { container, rerender } = render(<Transcript {...props} state={state} sessionId="window-d" />)
    expect(anchors(container)).not.toContain('user:u3')
    rerender(<Transcript {...props} state={state} sessionId="window-d" jump={{ anchor: 'user:u3', nonce: 1 }} />)
    expect(anchors(container)).toContain('user:u3')
  })
})

describe('the transcript window on the Chat path', () => {
  const userLog = (count: number) => Array.from({ length: count }, (_, i) => ({ kind: 'user', id: `u${String(i)}`, text: `message ${String(i)}`, images: [] }))

  async function shown(id: string, count = COUNT, jump?: { anchor: string; nonce: number }) {
    const { server, api } = chatApi()
    const element = (next?: { anchor: string; nonce: number }) => (
      <ApiProvider api={api}>
        <Conversation
          session={summary(id, 'Long', 'idle')}
          childOf={() => undefined}
          onOpenShells={() => undefined}
          onOpenSubagent={() => undefined}
          onSend={() => Promise.resolve()}
          onStop={() => undefined}
          onAnswer={() => Promise.resolve()}
          {...(next === undefined ? {} : { jump: next })}
        />
      </ApiProvider>
    )
    const view = render(element(jump))
    await replayed(server, userLog(count))
    return { ...view, jumpTo: (next: { anchor: string; nonce: number }) => { view.rerender(element(next)) } }
  }

  it('mounts only the last segments of a long session and loads earlier ones on demand', async () => {
    const { container } = await shown('chat-window-a')
    expect(anchors(container)).toHaveLength(WINDOW_SEGMENTS)
    expect(anchors(container)[0]).toBe(`user:u${String(COUNT - WINDOW_SEGMENTS)}`)
    fireEvent.click(screen.getByTestId('load-earlier'))
    expect(anchors(container)).toHaveLength(WINDOW_SEGMENTS + LOAD_STEP)
    expect(anchors(container)[0]).toBe(`user:u${String(COUNT - WINDOW_SEGMENTS - LOAD_STEP)}`)
  })

  it('loads earlier segments by itself when the top of the window scrolls near', async () => {
    const { container } = await shown('chat-window-e')
    act(() => { scrolledTo(screen.getByTestId('load-earlier').parentElement as Element, true) })
    expect(anchors(container)).toHaveLength(WINDOW_SEGMENTS + LOAD_STEP)
  })

  it('has no load control when the whole session fits the window', async () => {
    await shown('chat-window-b', 1)
    expect(screen.queryByTestId('load-earlier')).toBeNull()
  })

  it('mounts the message a session was left at when it sits above the window', async () => {
    rememberPlace('chat-window-c', { kind: 'anchor', anchor: 'user:u30', offset: 12 })
    const { container } = await shown('chat-window-c')
    expect(anchors(container)).toContain('user:u30')
    expect(anchors(container)[0]).toBe('user:u20')
  })

  it('mounts the message a search jumped to when it sits above the window', async () => {
    const { container, jumpTo } = await shown('chat-window-d')
    expect(anchors(container)).not.toContain('user:u3')
    jumpTo({ anchor: 'user:u3', nonce: 1 })
    expect(anchors(container)).toContain('user:u3')
  })
})
