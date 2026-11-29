import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

const SCROLL_ROOT_ATTRIBUTE = 'data-scroll-root'

export const SCROLL_ROOT_PROPS = { [SCROLL_ROOT_ATTRIBUTE]: '' }

export function useNearViewport(target: RefObject<Element | null>, margin: string): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = target.current
    if (element === null) return
    const root = element.closest(`[${SCROLL_ROOT_ATTRIBUTE}]`)
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries.at(-1)
        if (latest !== undefined) setNear(latest.isIntersecting)
      },
      { root, rootMargin: margin },
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [target, margin])
  return near
}
