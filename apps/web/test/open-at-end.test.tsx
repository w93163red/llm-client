import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream } from './fixtures.ts'
import { layoutChanged } from './resize-observer.ts'

const VIEWPORT = 400
const ROW = 200

function conversation(count: number, synced = true): ConversationState {
  const next = eventStream()
  let state = initialConversation
  for (let i = 0; i < count; i++) state = conversationReducer(state, { type: 'event', event: next({ kind: 'user', id: `u${String(i)}`, text: `message ${String(i)}`, images: [] }) })
  return synced ? conversationReducer(state, { type: 'synced' }) : state
}

const tops = new WeakMap<Element, number>()
const extras = new WeakMap<Element, number>()
const rowsOf = (scroller: Element) => scroller.querySelectorAll('[data-anchor]').length
const extraOf = (scroller: Element) => extras.get(scroller) ?? 0
const heightOf = (scroller: Element) => rowsOf(scroller) * ROW + extraOf(scroller)
const isTranscript = (element: Element) => element.getAttribute('data-testid') === 'transcript'

function defineGeometry(): void {
  const proto = HTMLElement.prototype
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return isTranscript(this) ? heightOf(this) : 0 } })
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get(this: HTMLElement) { return isTranscript(this) ? VIEWPORT : 0 } })
  Object.defineProperty(proto, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) { return tops.get(this) ?? 0 },
    set(this: HTMLElement, value: number) { tops.set(this, Math.min(Math.max(0, value), Math.max(0, heightOf(this) - VIEWPORT))) },
  })
  rects.mockImplementation(function (this: Element) {
    const box = (top: number) => ({ top, bottom: top + ROW, left: 0, right: 0, width: 0, height: ROW, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    const scroller = isTranscript(this) ? this : this.closest('[data-testid="transcript"]')
    if (scroller === null || this === scroller) return box(0)
    const index = [...scroller.querySelectorAll('[data-anchor]')].indexOf(this)
    return box(index * ROW + extraOf(scroller) - (tops.get(scroller) ?? 0))
  })
}

class Layout {
  private readonly scroller: HTMLElement
  constructor(scroller: HTMLElement) { this.scroller = scroller }
  get top() { return tops.get(this.scroller) ?? 0 }
  get height() { return heightOf(this.scroller) }
  gap() { return this.height - this.top - VIEWPORT }
  growAbove(by: number) {
    extras.set(this.scroller, extraOf(this.scroller) + by)
    act(() => { layoutChanged(this.scroller.firstElementChild ?? this.scroller) })
  }
  scrollTo(top: number) {
    tops.set(this.scroller, top)
    fireEvent.scroll(this.scroller)
  }
}

const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect')

function open(sessionId: string, state: ConversationState) {
  const element = (next: ConversationState) => <Transcript onOpenSubagent={() => undefined} state={next} agent="claude" now={0} onOpenShells={() => undefined} sessionId={sessionId} />
  const view = render(element(state))
  const scroller = screen.getByTestId('transcript')
  return { layout: new Layout(scroller), scroller, view, show: (next: ConversationState) => { view.rerender(element(next)) } }
}

const shown = () => screen.getByTestId('transcript').style.opacity !== '0'

beforeEach(() => {
  defineGeometry()
  Element.prototype.scrollIntoView = () => undefined
})
afterEach(cleanup)

describe('a transcript opens where the user left it', () => {
  it('stays unpainted until the session has loaded, then lands at the end in the same commit', () => {
    const { show, layout, scroller } = open('fresh-1', conversation(10, false))
    expect(shown()).toBe(false)
    expect(scroller.scrollTop).toBe(0)
    show(conversation(10))
    expect(shown()).toBe(true)
    expect(layout.gap()).toBe(0)
  })

  it('lands at the end for a session it never saw, and keeps following content that grows later', () => {
    const { layout } = open('fresh-2', conversation(10))
    layout.growAbove(600)
    expect(layout.gap()).toBe(0)
    expect(screen.queryByTestId('jump-to-latest')).toBeNull()
  })

  it('puts the user back on the same message after a visit to another page, even if the pixels differ', () => {
    const first = open('left-up', conversation(10))
    first.layout.scrollTo(700)
    fireEvent.wheel(first.scroller, { deltaY: -10 })
    first.view.unmount()
    const again = open('left-up', conversation(10))
    expect(again.layout.top).toBe(700)
    expect(screen.getByTestId('jump-to-latest')).toBeTruthy()
    expect(shown()).toBe(true)
  })

  it('holds the message while content above it grows after the open, until the user scrolls', () => {
    const first = open('late-above', conversation(10))
    first.layout.scrollTo(700)
    fireEvent.wheel(first.scroller, { deltaY: -10 })
    first.view.unmount()
    const again = open('late-above', conversation(10))
    again.layout.growAbove(300)
    expect(again.layout.top).toBe(1000)
    fireEvent.wheel(again.scroller, { deltaY: 10 })
    again.layout.growAbove(300)
    expect(again.layout.top).toBe(1000)
  })

  it('returns to the end when the user left at the end, however tall the session grew meanwhile', () => {
    const first = open('left-at-end', conversation(10))
    first.layout.scrollTo(first.layout.height - VIEWPORT)
    first.view.unmount()
    const again = open('left-at-end', conversation(14))
    expect(again.layout.gap()).toBe(0)
    expect(screen.queryByTestId('jump-to-latest')).toBeNull()
  })

  it('falls back to the end when the remembered message is gone', () => {
    const first = open('gone', conversation(10))
    first.layout.scrollTo(700)
    fireEvent.wheel(first.scroller, { deltaY: -10 })
    first.view.unmount()
    const again = open('gone', conversation(2))
    expect(again.layout.gap()).toBe(0)
  })

  it('keeps each session its own place', () => {
    const a = open('own-a', conversation(10))
    a.layout.scrollTo(300)
    fireEvent.wheel(a.scroller, { deltaY: -10 })
    a.view.unmount()
    const b = open('own-b', conversation(10))
    expect(b.layout.gap()).toBe(0)
    b.view.unmount()
    const back = open('own-a', conversation(10))
    expect(back.layout.top).toBe(300)
  })
})
