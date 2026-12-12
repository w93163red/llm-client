import { beforeEach, describe, expect, it } from 'vitest'
import { AT_END, consumeJump, jumpConsumed, peekPlace, placeOf, rememberPlace, scrollToPlace } from '../src/lib/scroll-place.ts'

function transcript(count: number, top: number) {
  const scroller = document.createElement('div')
  const box = (y: number) => ({ top: y, bottom: y + 100, left: 0, right: 0, width: 0, height: 100, x: 0, y, toJSON: () => ({}) }) as DOMRect
  let scrollTop = top
  scroller.getBoundingClientRect = () => box(0)
  Object.defineProperty(scroller, 'scrollTop', { get: () => scrollTop, set: (value: number) => { scrollTop = value } })
  Object.defineProperty(scroller, 'scrollHeight', { get: () => count * 100 })
  for (let i = 0; i < count; i++) {
    const item = document.createElement('div')
    item.dataset['anchor'] = `m:${String(i)}`
    item.getBoundingClientRect = () => box(i * 100 - scrollTop)
    scroller.append(item)
  }
  return scroller
}

describe('scroll place of a transcript', () => {
  it('is the end while following', () => {
    expect(placeOf(transcript(10, 300), true)).toEqual(AT_END)
  })

  it('is the first message still in view, with how far it sits from the top edge', () => {
    expect(placeOf(transcript(10, 350), false)).toEqual({ kind: 'anchor', anchor: 'm:3', offset: -50 })
  })

  it('scrolls back so the same message sits at the same offset, whatever the pixels were before', () => {
    const scroller = transcript(10, 0)
    expect(scrollToPlace(scroller, { kind: 'anchor', anchor: 'm:6', offset: -30 })).toBe(true)
    expect(scroller.scrollTop).toBe(630)
  })

  it('reports a message that is not in the transcript', () => {
    expect(scrollToPlace(transcript(3, 0), { kind: 'anchor', anchor: 'gone', offset: 0 })).toBe(false)
  })

  it('goes to the scroll height for the end', () => {
    const scroller = transcript(10, 0)
    scrollToPlace(scroller, AT_END)
    expect(scroller.scrollTop).toBe(1000)
  })
})

describe('scroll place memory', () => {
  beforeEach(() => {
    for (let i = 0; i < 60; i++) rememberPlace(`filler-${String(i)}`, AT_END)
  })

  it('keeps one place per session and the latest wins', () => {
    rememberPlace('a', AT_END)
    rememberPlace('a', { kind: 'anchor', anchor: 'm:1', offset: 4 })
    expect(peekPlace('a')).toEqual({ kind: 'anchor', anchor: 'm:1', offset: 4 })
    expect(peekPlace('never-opened')).toBeUndefined()
  })

  it('forgets the oldest session past the limit', () => {
    expect(peekPlace('filler-0')).toBeUndefined()
    expect(peekPlace('filler-59')).toEqual(AT_END)
  })

  it('remembers which search jump a session already applied', () => {
    expect(jumpConsumed('s', 3)).toBe(false)
    consumeJump('s', 3)
    expect(jumpConsumed('s', 3)).toBe(true)
    expect(jumpConsumed('s', 4)).toBe(false)
  })
})
