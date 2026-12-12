import { useCallback, useRef } from 'react'

/** A callback whose identity never changes and that always calls the latest `fn`. */
export function useStable<Args extends readonly unknown[], Result>(fn: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(fn)
  latest.current = fn
  return useCallback((...args: Args) => latest.current(...args), [])
}
