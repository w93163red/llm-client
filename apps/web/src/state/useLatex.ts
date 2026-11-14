import { useCallback, useEffect, useRef, useState } from 'react'
import type { LatexBuildRequest, LatexState } from '@mishu/protocol'
import { messageOf } from '@mishu/protocol'
import type { Api } from '../api/client.ts'

const BUSY_MS = 800
const IDLE_MS = 2500

export interface LatexLive {
  readonly state: LatexState | null
  readonly error: string | null
  readonly build: (request?: LatexBuildRequest) => void
  readonly cancel: () => void
}

export function useLatex(api: Api, sessionId: string): LatexLive {
  const [state, setState] = useState<LatexState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const poke = useRef<() => void>(() => undefined)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    setState(null)
    setError(null)
    const tick = (): void => {
      clearTimeout(timer)
      api.writing.latex(sessionId).then(
        (loaded) => {
          if (!live) return
          busy = loaded.build.state === 'building'
          setState(loaded)
          setError(null)
        },
        (failure: unknown) => { if (live) setError(messageOf(failure)) },
      ).finally(() => { if (live) timer = setTimeout(tick, busy ? BUSY_MS : IDLE_MS) })
    }
    poke.current = tick
    tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, sessionId])

  const build = useCallback((request?: LatexBuildRequest) => {
    setError(null)
    api.writing.build(sessionId, request).then(
      (loaded) => { setState(loaded) },
      (failure: unknown) => { setError(messageOf(failure)) },
    ).finally(() => { poke.current() })
  }, [api, sessionId])

  const cancel = useCallback(() => {
    api.writing.cancel(sessionId).then(() => { poke.current() }, (failure: unknown) => { setError(messageOf(failure)) })
  }, [api, sessionId])

  return { state, error, build, cancel }
}
