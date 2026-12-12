import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { placeOf, scrollToPlace } from './scroll-place.ts'
import type { Place } from './scroll-place.ts'

const AT_BOTTOM_PX = 2
const SETTLE_MS = 1000
const INTENT_MS = 500

export interface FollowTail {
  readonly following: boolean
  follow: () => void
  release: () => void
  land: (place: Place) => void
  place: () => Place | null
}

function scrollsInside(target: EventTarget | null, scroller: HTMLElement): boolean {
  for (let element = target instanceof Element ? target : null; element !== null && element !== scroller; element = element.parentElement) {
    if (element.scrollTop > 0 && element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY)) return true
  }
  return false
}

export function useFollowTail(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>): FollowTail {
  const [following, setFollowing] = useState(true)
  const on = useRef(true)
  const lastTop = useRef(0)
  const lastHeight = useRef(0)
  const pinned = useRef<Place | null>(null)
  const settle = useRef<number | undefined>(undefined)
  const lastInput = useRef(Number.NEGATIVE_INFINITY)

  const unpin = useCallback(() => {
    pinned.current = null
    window.clearTimeout(settle.current)
  }, [])

  const set = useCallback((next: boolean) => {
    on.current = next
    setFollowing(next)
  }, [])

  const stick = useCallback(() => {
    const element = scroller.current
    if (element === null) return
    element.scrollTop = element.scrollHeight
    lastTop.current = element.scrollTop
    lastHeight.current = element.scrollHeight
  }, [scroller])

  const follow = useCallback(() => {
    set(true)
    stick()
  }, [set, stick])

  const release = useCallback(() => {
    unpin()
    set(false)
  }, [set, unpin])

  const land = useCallback((place: Place) => {
    const element = scroller.current
    if (place.kind === 'end' || element === null) {
      follow()
      return
    }
    set(false)
    if (!scrollToPlace(element, place)) {
      follow()
      return
    }
    pinned.current = place
    lastTop.current = element.scrollTop
    lastHeight.current = element.scrollHeight
    settle.current = window.setTimeout(unpin, SETTLE_MS)
  }, [scroller, follow, set, unpin])

  const place = useCallback((): Place | null => {
    const element = scroller.current
    return element === null ? null : placeOf(element, on.current)
  }, [scroller])

  useEffect(() => {
    const element = scroller.current
    const body = content.current
    if (element === null || body === null) return
    const onScroll = () => {
      const top = element.scrollTop
      const height = element.scrollHeight
      if (height - top - element.clientHeight <= AT_BOTTOM_PX) set(true)
      else if (top < lastTop.current && performance.now() - lastInput.current < INTENT_MS) set(false)
      lastTop.current = top
      lastHeight.current = height
    }
    const onInput = () => {
      lastInput.current = performance.now()
      unpin()
    }
    const onWheel = (event: WheelEvent) => {
      onInput()
      if (event.deltaY < 0 && element.scrollTop > 0 && !scrollsInside(event.target, element)) set(false)
    }
    const observer = new ResizeObserver(() => {
      if (on.current) {
        stick()
        return
      }
      if (pinned.current === null) return
      scrollToPlace(element, pinned.current)
      lastTop.current = element.scrollTop
      lastHeight.current = element.scrollHeight
      window.clearTimeout(settle.current)
      settle.current = window.setTimeout(unpin, SETTLE_MS)
    })
    element.addEventListener('scroll', onScroll, { passive: true })
    element.addEventListener('wheel', onWheel, { passive: true })
    element.addEventListener('pointerdown', onInput, { passive: true })
    element.addEventListener('touchmove', onInput, { passive: true })
    element.addEventListener('keydown', onInput)
    observer.observe(body)
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', onScroll)
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('pointerdown', onInput)
      element.removeEventListener('touchmove', onInput)
      element.removeEventListener('keydown', onInput)
      observer.disconnect()
      unpin()
    }
  }, [scroller, content, set, stick, unpin])

  return { following, follow, release, land, place }
}
