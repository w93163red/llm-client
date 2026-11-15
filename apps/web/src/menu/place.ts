export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface Placement {
  readonly left: number
  readonly top: number
  readonly flippedX: boolean
  readonly flippedY: boolean
}

export const EDGE_MARGIN = 8
export const SUBMENU_OVERLAP = 4
const PANEL_PADDING = 6

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high))

function axis(anchor: number, size: number, room: number, margin: number): { position: number; flipped: boolean } {
  const fits = anchor + size <= room - margin
  const position = fits ? anchor : anchor - size
  return { position: clamp(position, margin, room - margin - size), flipped: !fits }
}

export function placeMenu(anchor: Point, size: Size, viewport: Size, margin = EDGE_MARGIN): Placement {
  const x = axis(anchor.x, size.width, viewport.width, margin)
  const y = axis(anchor.y, size.height, viewport.height, margin)
  return { left: x.position, top: y.position, flippedX: x.flipped, flippedY: y.flipped }
}

export function placeSubmenu(parent: Box, size: Size, viewport: Size, margin = EDGE_MARGIN): Placement {
  const opensRight = parent.right - SUBMENU_OVERLAP + size.width <= viewport.width - margin
  const left = opensRight ? parent.right - SUBMENU_OVERLAP : parent.left + SUBMENU_OVERLAP - size.width
  const top = clamp(parent.top - PANEL_PADDING, margin, viewport.height - margin - size.height)
  return { left: clamp(left, margin, viewport.width - margin - size.width), top, flippedX: !opensRight, flippedY: false }
}

export function anchorOfElement(box: Box, viewport: Size, margin = EDGE_MARGIN): Point {
  return {
    x: clamp(box.left, margin, viewport.width - margin),
    y: clamp(box.bottom, margin, viewport.height - margin),
  }
}
