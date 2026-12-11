import { useCallback, useState } from 'react'
import type { RefObject } from 'react'
import type { LayoutId } from '@mishu/protocol'
import type { ResizeHandleProps } from '../components/ResizeHandle.tsx'
import { heightMax, LAYOUT_SPECS, resolveSize } from '../lib/layout.ts'
import type { HeightPaneId } from '../lib/layout.ts'
import { useLayout } from './layout.tsx'
import { useElementSize } from './useElementSize.ts'

export interface Pane {
  readonly size: number | 'auto'
  readonly saved: number | 'auto'
  readonly live: boolean
  readonly resize: (px: number) => void
  readonly commit: (px: number) => void
  readonly reset: () => void
  readonly cancel: () => void
}

export type AutoPaneId = 'active' | 'peek'

export interface FixedPane extends Pane {
  readonly size: number
}

export function usePane(id: Exclude<LayoutId, AutoPaneId>): FixedPane
export function usePane(id: LayoutId): Pane
export function usePane(id: LayoutId): Pane {
  const { sizes, save } = useLayout()
  const [live, setLive] = useState<number | null>(null)

  const commit = useCallback((px: number) => {
    setLive(null)
    save(id, px)
  }, [id, save])
  const reset = useCallback(() => {
    setLive(null)
    save(id, null)
  }, [id, save])
  const cancel = useCallback(() => { setLive(null) }, [])

  const saved = resolveSize(sizes[id], LAYOUT_SPECS[id])
  return { size: live ?? saved, saved, live: live !== null, resize: setLive, commit, reset, cancel }
}

export type PaneHandleProps = Omit<ResizeHandleProps, 'label' | 'className' | 'style' | 'onCollapse'>

export interface HeightPane {
  readonly height: number | 'auto'
  readonly handle: PaneHandleProps
  readonly cancel: () => void
}

export function useHeightPane(id: HeightPaneId, box: RefObject<HTMLElement | null>): HeightPane {
  const pane = usePane(id)
  const own = useElementSize(() => box.current)
  const container = useElementSize(() => box.current?.parentElement ?? null)
  const max = heightMax(id, container.height)
  const height = pane.size === 'auto' ? 'auto' : Math.min(pane.size, max)
  return {
    height,
    cancel: pane.cancel,
    handle: {
      id,
      axis: 'height',
      value: height === 'auto' ? own.height : height,
      min: LAYOUT_SPECS[id].min,
      max,
      sign: -1,
      measure: () => box.current?.offsetHeight ?? 0,
      onResize: pane.resize,
      onCommit: pane.commit,
      onReset: pane.reset,
    },
  }
}
