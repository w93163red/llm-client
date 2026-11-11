import { useCallback, useEffect, useState } from 'react'

export interface Polled<T> {
  readonly value: T | null
  readonly failed: boolean
  readonly refresh: () => void
}

export function usePoll<T>(load: () => Promise<T>, intervalMs: number): Polled<T> {
  const [value, setValue] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    let reported = false
    const run = () => {
      load().then(
        (loaded) => {
          reported = false
          if (!live) return
          setValue(loaded)
          setFailed(false)
        },
        (error: unknown) => {
          if (!reported) console.error('poll failed, keeping the last data', error)
          reported = true
          if (live) setFailed(true)
        },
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
  return { value, failed, refresh }
}
