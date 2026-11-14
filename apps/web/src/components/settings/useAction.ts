import { useCallback, useState } from 'react'

export interface Action {
  readonly busy: boolean
  readonly error: string | null
  readonly run: (work: () => Promise<unknown>) => Promise<boolean>
  readonly clear: () => void
}

export function useAction(): Action {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      setBusy(false)
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The request failed.')
      setBusy(false)
      return false
    }
  }, [])
  const clear = useCallback(() => { setError(null) }, [])
  return { busy, error, run, clear }
}
