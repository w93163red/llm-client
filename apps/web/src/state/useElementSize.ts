import { useLayoutEffect, useRef, useState } from 'react'

export interface ElementSize {
  readonly width: number
  readonly height: number
}

const UNMEASURED: ElementSize = { width: 0, height: 0 }

export function useElementSize(resolveOnMount: () => HTMLElement | null): ElementSize {
  const [size, setSize] = useState(UNMEASURED)
  const resolver = useRef(resolveOnMount)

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
