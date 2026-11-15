import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

const ANCHOR = '[data-anchor]'
const MOVES = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End'])

export function useRovingAnchors(scroller: RefObject<HTMLElement | null>): void {
  const remembered = useRef<Element | null>(null)

  useEffect(() => {
    const element = scroller.current
    if (element === null) return undefined
    const anchors = () => [...element.querySelectorAll<HTMLElement>(ANCHOR)]
    const mark = () => {
      const all = anchors()
      const current = remembered.current !== null && all.includes(remembered.current as HTMLElement) ? remembered.current : all.at(-1)
      for (const anchor of all) anchor.tabIndex = anchor === current ? 0 : -1
    }
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches(ANCHOR)) {
        remembered.current = event.target
        mark()
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches(ANCHOR) || !MOVES.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const all = anchors()
      const at = all.indexOf(target)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), all.length - 1)
      event.preventDefault()
      const destination = all[next]
      destination?.focus({ preventScroll: true })
      destination?.scrollIntoView({ block: 'nearest' })
    }
    mark()
    const observer = new MutationObserver(mark)
    observer.observe(element, { childList: true, subtree: true })
    element.addEventListener('focusin', onFocusIn)
    element.addEventListener('keydown', onKeyDown)
    return () => {
      observer.disconnect()
      element.removeEventListener('focusin', onFocusIn)
      element.removeEventListener('keydown', onKeyDown)
    }
  }, [scroller])
}
