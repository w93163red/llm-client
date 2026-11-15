import { describe, expect, it } from 'vitest'
import { anchorOfElement, placeMenu, placeSubmenu } from '../src/menu/place.ts'

const VIEW = { width: 1000, height: 700 }
const SIZE = { width: 200, height: 120 }

describe('placing a menu at a point', () => {
  it('opens down and to the right of the pointer when it fits', () => {
    expect(placeMenu({ x: 100, y: 80 }, SIZE, VIEW)).toEqual({ left: 100, top: 80, flippedX: false, flippedY: false })
  })

  it('flips to the left of the pointer at the right edge and above it at the bottom edge', () => {
    expect(placeMenu({ x: 900, y: 650 }, SIZE, VIEW)).toEqual({ left: 700, top: 530, flippedX: true, flippedY: true })
  })

  it('treats the margin as part of the edge: 8 px from the right edge still flips', () => {
    expect(placeMenu({ x: 792, y: 10 }, SIZE, VIEW).flippedX).toBe(false)
    expect(placeMenu({ x: 792.5, y: 10 }, SIZE, VIEW).flippedX).toBe(true)
  })

  it('stays inside the window when neither side has room', () => {
    expect(placeMenu({ x: 60, y: 50 }, { width: 400, height: 900 }, { width: 300, height: 700 })).toEqual({ left: 8, top: 8, flippedX: true, flippedY: true })
  })
})

describe('placing a submenu next to its parent item', () => {
  const parent = { left: 100, top: 200, right: 300, bottom: 230 }

  it('opens on the right, overlapping the parent by 4 px and level with the item top less the panel padding', () => {
    expect(placeSubmenu(parent, SIZE, VIEW)).toEqual({ left: 296, top: 194, flippedX: false, flippedY: false })
  })

  it('flips to the left of the parent when the right side has no room', () => {
    expect(placeSubmenu({ left: 700, top: 200, right: 900, bottom: 230 }, SIZE, VIEW)).toEqual({ left: 504, top: 194, flippedX: true, flippedY: false })
  })

  it('slides up when it would run off the bottom', () => {
    expect(placeSubmenu({ left: 100, top: 650, right: 300, bottom: 680 }, SIZE, VIEW).top).toBe(572)
  })
})

describe('anchoring at a focused element', () => {
  it('uses the bottom left corner of the element, kept inside the window', () => {
    expect(anchorOfElement({ left: 40, top: 100, right: 240, bottom: 130 }, VIEW)).toEqual({ x: 40, y: 130 })
    expect(anchorOfElement({ left: -20, top: 100, right: 240, bottom: 900 }, VIEW)).toEqual({ x: 8, y: 692 })
  })
})
