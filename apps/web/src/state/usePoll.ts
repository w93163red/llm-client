import { useCallback, useEffect, useState } from 'react'

export interface Polled<T> {
  readonly value: T | null
  readonly refresh: () => void
}

export function usePoll<T>(load: () => Promise<T>, intervalMs: number): Polled<T> {
  const [value, setValue] = useState<T | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    const run = () => {
      load().then(
        (loaded) => { if (live) setValue(loaded) },
        () => undefined,
      )
    }
    run()
    const timer = setInterval(run, intervalMs)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [load, intervalMs, tick])
  const refresh = useCallback(() => { setTick((count) => count + 1) }, [])
  return { value, refresh }
}
