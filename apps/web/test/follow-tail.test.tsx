import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Conversation } from '../src/components/Conversation.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { initialConversation } from '../src/conversation/reducer.ts'
import { NOW, summary } from './fixtures.ts'
import { layoutChanged } from './resize-observer.ts'

const VIEWPORT = 400

interface Geometry {
  height: number
  readonly scroller: HTMLElement
  top: () => number
  setTop: (top: number) => void
  grow: (by: number, observed?: boolean) => void
}

function geometry(scroller: HTMLElement, height: number): Geometry {
  const model = { height, top: 0 }
  const max = () => Math.max(0, model.height - VIEWPORT)
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => model.height })
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => VIEWPORT })
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => model.top, set: (top: number) => { model.top = Math.min(Math.max(0, top), max()) } })
  return {
    get height() { return model.height },
    scroller,
    top: () => model.top,
    setTop: (top) => { model.top = top; fireEvent.scroll(scroller) },
    grow: (by, observed = true) => {
      model.height += by
      if (observed) act(() => { layoutChanged() })
    },
  }
}

function open(props: { sessionId?: string; sends?: number } = {}) {
  const element = (next: { sessionId?: string; sends?: number }) => (
    <Transcript state={initialConversation} agent="claude" now={0} onOpenShells={() => undefined} {...next} />
  )
  const view = render(element(props))
  const geo = geometry(screen.getByTestId('transcript'), 1000)
  act(() => { layoutChanged() })
  return { geo, again: (next: { sessionId?: string; sends?: number }) => { view.rerender(element(next)) } }
}

const jumpButton = () => screen.queryByTestId('jump-to-latest')
const atEnd = (geo: Geometry) => geo.top() === geo.height - VIEWPORT

describe('Transcript follows the end', () => {
  it('starts at the end and follows content that grows without a render', () => {
    const { geo } = open()
    expect(atEnd(geo)).toBe(true)
    geo.grow(500)
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
  })

  it('lets go as soon as the wheel goes up and shows the jump button', () => {
    const { geo } = open()
    geo.setTop(500)
    fireEvent.wheel(geo.scroller, { deltaY: -40 })
    expect(jumpButton()).not.toBeNull()
    geo.grow(500)
    expect(geo.top()).toBe(500)
  })

  it('lets go when the view moves up by any other means and the content did not change', () => {
    const { geo } = open()
    geo.setTop(500)
    expect(jumpButton()).not.toBeNull()
    geo.grow(500)
    expect(geo.top()).toBe(500)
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

  it('follows again when the user scrolls back to the end', () => {
    const { geo } = open()
    geo.setTop(500)
    expect(jumpButton()).not.toBeNull()
    geo.setTop(geo.height - VIEWPORT)
    expect(jumpButton()).toBeNull()
    geo.grow(300)
    expect(atEnd(geo)).toBe(true)
  })

  it('goes to the end when a message is sent, and when another session opens', () => {
    const { geo, again } = open({ sessionId: 'a', sends: 0 })
    geo.setTop(100)
    again({ sessionId: 'a', sends: 1 })
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
    geo.setTop(100)
    again({ sessionId: 'b', sends: 1 })
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
  })

  it('goes to the end and follows again when the jump button is clicked', () => {
    const { geo } = open()
    geo.setTop(100)
    fireEvent.click(screen.getByTestId('jump-to-latest'))
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
    geo.grow(200)
    expect(atEnd(geo)).toBe(true)
  })
})

describe('Conversation sends', () => {
  it('scrolls to the end when the composer sends a message', () => {
    const onSend = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    render(
      <Conversation
        session={summary('main', 'Title', 'idle')}
        state={initialConversation}
        now={NOW}
        childOf={() => undefined}
        onOpenShells={() => undefined}
        onSend={onSend}
        onStop={() => undefined}
        onAnswer={() => Promise.resolve()}
      />,
    )
    const geo = geometry(screen.getByTestId('transcript'), 1000)
    act(() => { layoutChanged() })
    geo.setTop(100)
    expect(jumpButton()).not.toBeNull()
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } })
    fireEvent.click(screen.getByTestId('send-button'))
    expect(onSend).toHaveBeenCalledWith('hello', [])
    expect(atEnd(geo)).toBe(true)
    expect(jumpButton()).toBeNull()
  })
})
