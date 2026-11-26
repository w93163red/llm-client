import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { LayoutId, LayoutSizes } from '@mishu/protocol'
import type { LayoutApi } from '../api/layout.ts'

export interface LayoutState {
  readonly sizes: LayoutSizes
  /** False until the saved sizes have loaded or failed to load. Hide the panes until then so they do not jump. */
  readonly ready: boolean
  /** Null resets the pane to its default. */
  readonly save: (id: LayoutId, size: number | null) => void
}

const NO_PROVIDER: LayoutState = { sizes: {}, ready: true, save: () => undefined }

const LayoutContext = createContext<LayoutState>(NO_PROVIDER)

export function LayoutProvider({ api, children }: { api: { layout: LayoutApi }; children: ReactNode }) {
  const [sizes, setSizes] = useState<LayoutSizes>({})
  const [ready, setReady] = useState(false)
  const writes = useRef<Partial<Record<LayoutId, Promise<void>>>>({})
  const layout = api.layout

  useEffect(() => {
    let live = true
    layout.get().then(
      (loaded) => {
        if (!live) return
        setSizes(loaded)
        setReady(true)
      },
      () => {
        if (live) setReady(true)
      },
    )
    return () => {
      live = false
    }
  }, [layout])

  const save = useCallback(
    (id: LayoutId, size: number | null) => {
      setSizes((current) => (size === null ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)) : { ...current, [id]: size }))
      writes.current[id] = (writes.current[id] ?? Promise.resolve()).then(() => layout.set(id, size)).catch(() => undefined)
    },
    [layout],
  )

  const value = useMemo<LayoutState>(() => ({ sizes, ready, save }), [sizes, ready, save])
  return <LayoutContext value={value}>{children}</LayoutContext>
}

export function useLayout(): LayoutState {
  return useContext(LayoutContext)
}
