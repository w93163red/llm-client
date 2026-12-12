import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { LayoutId, LayoutShown, LayoutSizes, ShellPane } from '@mishu/protocol'
import type { LayoutApi } from '../api/layout.ts'

export interface LayoutState {
  readonly sizes: LayoutSizes
  readonly shown: LayoutShown
  readonly ready: boolean
  readonly save: (id: LayoutId, size: number | null) => void
  readonly saveShown: (pane: ShellPane, shown: boolean) => void
}

const NO_PROVIDER: LayoutState = { sizes: {}, shown: {}, ready: true, save: () => undefined, saveShown: () => undefined }

const LayoutContext = createContext<LayoutState>(NO_PROVIDER)

export function LayoutProvider({ api, children }: { api: { layout: LayoutApi }; children: ReactNode }) {
  const [sizes, setSizes] = useState<LayoutSizes>({})
  const [shown, setShown] = useState<LayoutShown>({})
  const [ready, setReady] = useState(false)
  const writes = useRef<Partial<Record<LayoutId, Promise<void>>>>({})
  const latestShown = useRef<LayoutShown>({})
  const shownWrites = useRef<Promise<void>>(Promise.resolve())
  const layout = api.layout

  useEffect(() => {
    let live = true
    layout.get().then(
      (loaded) => {
        if (!live) return
        setSizes(loaded.sizes)
        latestShown.current = loaded.shown
        setShown(loaded.shown)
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

  const saveShown = useCallback(
    (pane: ShellPane, isShown: boolean) => {
      if ((latestShown.current[pane] ?? true) === isShown) return
      latestShown.current = { ...latestShown.current, [pane]: isShown }
      setShown((current) => ({ ...current, [pane]: isShown }))
      shownWrites.current = shownWrites.current.then(() => layout.setShown(pane, isShown)).catch(() => undefined)
    },
    [layout],
  )

  const value = useMemo<LayoutState>(() => ({ sizes, shown, ready, save, saveShown }), [sizes, shown, ready, save, saveShown])
  return <LayoutContext value={value}>{children}</LayoutContext>
}

export function useLayout(): LayoutState {
  return useContext(LayoutContext)
}
