import type { ComponentProps } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation } from '../src/components/Conversation.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, summary } from './fixtures.ts'
import { chatApi, replayed } from './conversation-harness.tsx'
import { layoutChanged } from './resize-observer.ts'

const VIEWPORT = 400
const SYNCED = conversationReducer(initialConversation, { type: 'synced' })

interface Geometry {
  readonly scroller: HTMLElement
  readonly height: number
  readonly viewport: number
  top: () => number
  setTop: (top: number) => void
  dragTo: (top: number) => void
  grow: (by: number, observed?: boolean) => void
  shrinkViewport: (by: number) => void
}

function geometry(scroller: HTMLElement, height: number): Geometry {
  const column = scroller.firstElementChild
  if (column === null) throw new Error('the transcript has no column')
  const model = { height, viewport: VIEWPORT, top: 0 }
  const max = () => Math.max(0, model.height - model.viewport)
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => model.height })
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => model.viewport })
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => model.top, set: (top: number) => { model.top = Math.min(Math.max(0, top), max()) } })
  return {
    scroller,
    get height() { return model.height },
    get viewport() { return model.viewport },
    top: () => model.top,
    setTop: (top) => { model.top = top; fireEvent.scroll(scroller) },
    dragTo: (top) => { fireEvent.pointerDown(scroller); model.top = top; fireEvent.scroll(scroller) },
    grow: (by, observed = true) => {
      model.height += by
      if (observed) act(() => { layoutChanged(column) })
    },
    shrinkViewport: (by) => {
      model.viewport -= by
      act(() => { layoutChanged(scroller) })
    },
  }
}

function open(props: { sessionId?: string; sends?: number } = {}) {
  const element = (next: { sessionId?: string; sends?: number }) => (
    <Transcript onOpenSubagent={() => undefined} state={SYNCED} agent="claude" onOpenShells={() => undefined} {...next} />
  )
  const view = render(element(props))
  const geo = geometry(screen.getByTestId('transcript'), 1000)
  act(() => { layoutChanged(geo.scroller.firstElementChild ?? geo.scroller) })
  return { geo, again: (next: { sessionId?: string; sends?: number }) => { view.rerender(element(next)) } }
}

const jumpButton = () => screen.queryByTestId('jump-to-latest')
const atEnd = (geo: Geometry) => geo.top() === geo.height - geo.viewport

describe('Transcript follows the end', () => {
  it('starts at the end and follows content that grows without a render', () => {
    const { geo } = open()
    expect(atEnd(geo)).toBe(true)
    geo.grow(500)
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
  })

  it('keeps the reading position when a lone command is expanded while following', () => {
    const next = eventStream()
    const start = conversationReducer(initialConversation, { type: 'event', event: next({ kind: 'tool.start', toolCallId: 'cmd', toolKind: 'execute', title: 'Read build log' }) })
    const state = conversationReducer(conversationReducer(start, { type: 'event', event: next({ kind: 'tool.update', toolCallId: 'cmd', status: 'in_progress', content: [], output: 'first line\nsecond line' }) }), { type: 'synced' })
    render(<Transcript state={state} agent="codex" onOpenSubagent={() => undefined} onOpenShells={() => undefined} />)
    const geo = geometry(screen.getByTestId('transcript'), 1000)
    geo.grow(0)
    expect(atEnd(geo)).toBe(true)
    const top = geo.top()
    fireEvent.click(screen.getByRole('button', { name: 'Read build log', expanded: false }))
    geo.grow(500)
    expect(geo.top()).toBe(top)
    expect(screen.getByRole('button', { name: 'Read build log', expanded: true })).toBeTruthy()
  })

  it('lets go as soon as the wheel goes up and shows the jump button', () => {
    const { geo } = open()
    geo.setTop(500)
    fireEvent.wheel(geo.scroller, { deltaY: -40 })
    expect(jumpButton()).not.toBeNull()
    geo.grow(500)
    expect(geo.top()).toBe(500)
  })

  it('lets go when the user drags the scrollbar up, which sends no wheel event', () => {
    const { geo } = open()
    geo.dragTo(500)
    expect(jumpButton()).not.toBeNull()
    geo.grow(500)
    expect(geo.top()).toBe(500)
  })

  it('does not let go when the browser moves the view up a few pixels while content grows, as it does when it rounds or anchors', () => {
    const { geo } = open()
    geo.grow(1000)
    expect(atEnd(geo)).toBe(true)
    geo.setTop(geo.top() - 5)
    expect(jumpButton()).toBeNull()
    geo.grow(300)
    expect(atEnd(geo)).toBe(true)
  })

  it('does not take a scroll that came with a layout change for the user', () => {
    const { geo } = open()
    geo.grow(48, false)
    geo.setTop(geo.top() - 5)
    expect(jumpButton()).toBeNull()
  })

  it('does not let go for a wheel over a block that scrolls inside', () => {
    const { geo } = open()
    const inner = document.createElement('pre')
    inner.style.overflowY = 'auto'
    Object.defineProperty(inner, 'scrollHeight', { value: 300 })
    Object.defineProperty(inner, 'clientHeight', { value: 100 })
    inner.scrollTop = 50
    geo.scroller.firstElementChild?.append(inner)
    fireEvent.wheel(inner, { deltaY: -40 })
    expect(jumpButton()).toBeNull()
  })

  it('keeps following when the wheel goes up over a view that does not scroll', () => {
    const { geo } = open()
    geo.grow(VIEWPORT - geo.height)
    expect(geo.top()).toBe(0)
    fireEvent.wheel(geo.scroller, { deltaY: -40 })
    expect(jumpButton()).toBeNull()
  })

  it('lets go on a wheel up even before the view has moved', () => {
    const { geo } = open()
    fireEvent.wheel(geo.scroller, { deltaY: -40 })
    expect(jumpButton()).not.toBeNull()
    const top = geo.top()
    geo.grow(500)
    expect(geo.top()).toBe(top)
  })

  it('keeps following when the wheel goes down', () => {
    const { geo } = open()
    fireEvent.wheel(geo.scroller, { deltaY: 40 })
    expect(jumpButton()).toBeNull()
    geo.grow(500)
    expect(atEnd(geo)).toBe(true)
  })

  it('stays at the end when the view gets shorter, as it does when the composer grows', () => {
    const { geo } = open()
    geo.shrinkViewport(120)
    expect(atEnd(geo)).toBe(true)
  })

  it('follows again when the user scrolls back to the end', () => {
    const { geo } = open()
    geo.dragTo(500)
    expect(jumpButton()).not.toBeNull()
    geo.setTop(geo.height - geo.viewport)
    expect(jumpButton()).toBeNull()
    geo.grow(300)
    expect(atEnd(geo)).toBe(true)
  })

  it('goes to the end when a message is sent', () => {
    const { geo, again } = open({ sessionId: 'a', sends: 0 })
    geo.setTop(100)
    again({ sessionId: 'a', sends: 1 })
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
  })

  it('goes to the end and follows again when the jump button is clicked', () => {
    const { geo } = open()
    geo.dragTo(100)
    fireEvent.click(screen.getByTestId('jump-to-latest'))
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
    geo.grow(200)
    expect(atEnd(geo)).toBe(true)
  })
})

describe('Transcript search jump', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = () => undefined
  })

  it('lets go of the end, so the view stays on the matched message while the reply grows', () => {
    const next = eventStream()
    const event = conversationReducer(initialConversation, { type: 'event', event: next({ kind: 'user', id: 'u1', text: 'find me', images: [] }) })
    const synced = conversationReducer(event, { type: 'synced' })
    const props = { agent: 'claude', onOpenShells: () => undefined, sessionId: 'a' } as const
    const view = render(<Transcript onOpenSubagent={() => undefined} {...props} state={synced} />)
    const geo = geometry(screen.getByTestId('transcript'), 1000)
    act(() => { layoutChanged(geo.scroller.firstElementChild ?? geo.scroller) })
    expect(atEnd(geo)).toBe(true)
    view.rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={synced} jump={{ anchor: 'user:u1', nonce: 1 }} />)
    expect(jumpButton()).not.toBeNull()
    const top = geo.top()
    geo.grow(500)
    expect(geo.top()).toBe(top)
  })
})

describe('Conversation sends', () => {
  it('scrolls to the end when the composer sends a message', async () => {
    const onSend = vi.fn<ComponentProps<typeof Conversation>['onSend']>(() => Promise.resolve())
    const { server, api } = chatApi()
    render(
      <ApiProvider api={api}>
        <Conversation onOpenSubagent={() => undefined}
          session={summary('main', 'Title', 'idle')}
          childOf={() => undefined}
          onOpenShells={() => undefined}
          onSend={onSend}
          onStop={() => undefined}
          onAnswer={() => Promise.resolve()}
        />
      </ApiProvider>,
    )
    await replayed(server, [])
    const geo = geometry(screen.getByTestId('transcript'), 1000)
    act(() => { layoutChanged(geo.scroller.firstElementChild ?? geo.scroller) })
    geo.dragTo(100)
    expect(jumpButton()).not.toBeNull()
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } })
    fireEvent.click(screen.getByTestId('send-button'))
    expect(onSend).toHaveBeenCalledWith('hello', { images: [], files: [], mentions: [] }, 'now')
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
  })
})
