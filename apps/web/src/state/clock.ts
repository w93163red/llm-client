import { useCallback, useSyncExternalStore } from 'react'

interface Ticker {
  now: number
  readonly listeners: Set<() => void>
  timer: ReturnType<typeof setInterval> | undefined
}

const tickers = new Map<number, Ticker>()

function tickerFor(intervalMs: number): Ticker {
  let ticker = tickers.get(intervalMs)
  if (ticker === undefined) {
    ticker = { now: Date.now(), listeners: new Set(), timer: undefined }
    tickers.set(intervalMs, ticker)
  }
  return ticker
}

function subscribeTo(intervalMs: number, listener: () => void): () => void {
  const ticker = tickerFor(intervalMs)
  if (ticker.listeners.size === 0) {
    ticker.now = Date.now()
    ticker.timer = setInterval(() => {
      ticker.now = Date.now()
      for (const notify of ticker.listeners) notify()
    }, intervalMs)
  }
  ticker.listeners.add(listener)
  return () => {
    ticker.listeners.delete(listener)
    if (ticker.listeners.size === 0) {
      clearInterval(ticker.timer)
      ticker.timer = undefined
    }
  }
}

/** Current time that re-renders only the component that calls it, once per interval. */
export function useClock(intervalMs = 1000): number {
  const subscribe = useCallback((listener: () => void) => subscribeTo(intervalMs, listener), [intervalMs])
  return useSyncExternalStore(subscribe, () => tickerFor(intervalMs).now)
}
