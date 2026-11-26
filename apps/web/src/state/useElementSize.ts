import { useLayoutEffect, useRef, useState } from 'react'

export interface ElementSize {
  readonly width: number
  readonly height: number
}

const UNMEASURED: ElementSize = { width: 0, height: 0 }

/**
 * The border-box size of an element, kept current by a ResizeObserver. It is 0 by 0 until measured, which is also all it ever reports where layout does not exist (jsdom).
 * `resolve` is read once, after the first render, so it may reach the element through a ref.
 */
export function useElementSize(resolve: () => HTMLElement | null): ElementSize {
  const [size, setSize] = useState(UNMEASURED)
  const resolver = useRef(resolve)

  useLayoutEffect(() => {
    const element = resolver.current()
    if (element === null) return undefined
    const read = () => {
      setSize((previous) => (previous.width === element.offsetWidth && previous.height === element.offsetHeight ? previous : { width: element.offsetWidth, height: element.offsetHeight }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [])

  return size
}
