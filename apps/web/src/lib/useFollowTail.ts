import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

const AT_BOTTOM_PX = 2

export interface FollowTail {
  readonly following: boolean
  follow: () => void
  release: () => void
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

  const release = useCallback(() => { set(false) }, [set])

  useEffect(() => {
    const element = scroller.current
    const body = content.current
    if (element === null || body === null) return
    const onScroll = () => {
      const top = element.scrollTop
      const height = element.scrollHeight
      if (height - top - element.clientHeight <= AT_BOTTOM_PX) set(true)
      else if (top < lastTop.current && height === lastHeight.current) set(false)
      lastTop.current = top
      lastHeight.current = height
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && element.scrollTop > 0 && !scrollsInside(event.target, element)) set(false)
    }
    const observer = new ResizeObserver(() => { if (on.current) stick() })
    element.addEventListener('scroll', onScroll, { passive: true })
    element.addEventListener('wheel', onWheel, { passive: true })
    observer.observe(body)
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', onScroll)
      element.removeEventListener('wheel', onWheel)
      observer.disconnect()
    }
  }, [scroller, content, set, stick])

  return { following, follow, release }
}
