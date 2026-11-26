import { useCallback, useState } from 'react'
import type { RefObject } from 'react'
import type { LayoutId } from '@mishu/protocol'
import type { ResizeHandleProps } from '../components/ResizeHandle.tsx'
import { heightMax, LAYOUT_SPECS, resolveSize } from '../lib/layout.ts'
import type { HeightPaneId } from '../lib/layout.ts'
import { useLayout } from './layout.tsx'
import { useElementSize } from './useElementSize.ts'

export interface Pane {
  /** The live drag size while a drag runs, else the saved size, else the default. */
  readonly size: number | 'auto'
  /** True while a size is being dragged and not yet saved. */
  readonly live: boolean
  /** Shows a size without saving it. */
  readonly resize: (px: number) => void
  /** Saves a size and ends the live one. */
  readonly commit: (px: number) => void
  /** Back to the default, saved. */
  readonly reset: () => void
  /** Drops the live size and keeps the saved one. */
  readonly cancel: () => void
}

/** Panes whose default is 'auto' size to their content until the user drags them. */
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

  return { size: live ?? resolveSize(sizes[id], LAYOUT_SPECS[id]), live: live !== null, resize: setLive, commit, reset, cancel }
}

export type PaneHandleProps = Omit<ResizeHandleProps, 'label' | 'className' | 'style' | 'onCollapse'>

export interface HeightPane {
  /** The height to apply to the box: a pixel size held within what the container allows, or 'auto' until the user drags. */
  readonly height: number | 'auto'
  readonly handle: PaneHandleProps
  readonly cancel: () => void
}

/**
 * A pane stacked in a column whose top border is the handle. Dragging up grows it, and the container's height bounds it.
 * `box` is the element that takes the height, and its parent is the container.
 */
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
