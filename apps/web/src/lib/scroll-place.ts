const MAX_SESSIONS = 50

export type Place = { readonly kind: 'end' } | { readonly kind: 'anchor'; readonly anchor: string; readonly offset: number }

export const AT_END: Place = { kind: 'end' }

const places = new Map<string, Place>()
const consumedJumps = new Map<string, number>()

export function rememberPlace(sessionId: string, place: Place): void {
  places.delete(sessionId)
  places.set(sessionId, place)
  for (const stale of places.keys()) {
    if (places.size <= MAX_SESSIONS) break
    places.delete(stale)
  }
}

export function peekPlace(sessionId: string): Place | undefined {
  return places.get(sessionId)
}

export function jumpConsumed(sessionId: string, nonce: number): boolean {
  return consumedJumps.get(sessionId) === nonce
}

export function consumeJump(sessionId: string, nonce: number): void {
  consumedJumps.set(sessionId, nonce)
}

function anchored(scroller: HTMLElement, anchor: string): HTMLElement | undefined {
  return [...scroller.querySelectorAll<HTMLElement>('[data-anchor]')].find((candidate) => candidate.dataset['anchor'] === anchor)
}

export function placeOf(scroller: HTMLElement, following: boolean): Place | null {
  if (following) return AT_END
  const top = scroller.getBoundingClientRect().top
  for (const candidate of scroller.querySelectorAll<HTMLElement>('[data-anchor]')) {
    const box = candidate.getBoundingClientRect()
    const anchor = candidate.dataset['anchor']
    if (box.bottom > top + 1 && anchor !== undefined) return { kind: 'anchor', anchor, offset: box.top - top }
  }
  return null
}

export function scrollToPlace(scroller: HTMLElement, place: Place): boolean {
  if (place.kind === 'end') {
    scroller.scrollTop = scroller.scrollHeight
    return true
  }
  const target = anchored(scroller, place.anchor)
  if (target === undefined) return false
  scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - place.offset
  return true
}
