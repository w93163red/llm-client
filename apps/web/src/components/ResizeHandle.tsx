import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import type { LayoutId } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { dragSize, keySize } from '../lib/layout.ts'
import type { LayoutAxis } from '../lib/layout.ts'
import styles from './ResizeHandle.module.css'

export const KEY_COMMIT_DELAY_MS = 250

export interface ResizeHandleProps {
  id: LayoutId
  axis: LayoutAxis
  label: string
  value: number
  min: number
  max: number
  /** +1 when moving the pointer right or down grows the pane, -1 when it shrinks it. */
  sign: 1 | -1
  /** The pane's size right now, read when a drag starts. Pass it when `value` is not the rendered size, for example a pane that sizes itself to its content. */
  measure?: () => number
  onResize: (px: number) => void
  onCommit: (px: number) => void
  onReset: () => void
  /** Present only for a pane that closes when dragged far below its minimum. */
  onCollapse?: () => void
  className?: string | undefined
  style?: CSSProperties | undefined
}

interface Drag {
  readonly pointerId: number
  readonly origin: number
  readonly start: number
  last: number | null
}

interface PendingKey {
  readonly timer: ReturnType<typeof setTimeout>
  readonly size: number
}

// jsdom has no pointer capture API, so the calls are optional.
function pointerCapture(target: HTMLElement): Partial<Pick<HTMLElement, 'setPointerCapture' | 'releasePointerCapture'>> {
  return target
}

function setDocumentDragging(dragging: boolean, axis: LayoutAxis) {
  const root = document.documentElement.style
  if (dragging) {
    root.setProperty('user-select', 'none')
    root.setProperty('-webkit-user-select', 'none')
    root.setProperty('cursor', axis === 'width' ? 'col-resize' : 'row-resize')
  } else {
    root.removeProperty('user-select')
    root.removeProperty('-webkit-user-select')
    root.removeProperty('cursor')
  }
}

export function ResizeHandle(props: ResizeHandleProps) {
  const { id, axis, label, value, min, max, sign, className, style } = props
  const [dragging, setDragging] = useState(false)
  const latest = useRef(props)
  const drag = useRef<Drag | null>(null)
  const pending = useRef<PendingKey | null>(null)

  useLayoutEffect(() => {
    latest.current = props
  })

  function flushKey() {
    const key = pending.current
    if (key === null) return
    clearTimeout(key.timer)
    pending.current = null
    latest.current.onCommit(key.size)
  }

  useEffect(
    () => () => {
      flushKey()
      if (drag.current !== null) setDocumentDragging(false, latest.current.axis)
      drag.current = null
    },
    [],
  )

  function endDrag(target: HTMLElement, commit: boolean) {
    const current = drag.current
    if (current === null) return
    drag.current = null
    setDocumentDragging(false, axis)
    setDragging(false)
    try {
      pointerCapture(target).releasePointerCapture?.(current.pointerId)
    } catch {
      // Nothing was captured.
    }
    if (commit && current.last !== null) latest.current.onCommit(current.last)
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current !== null) return
    event.currentTarget.focus({ preventScroll: true })
    try {
      pointerCapture(event.currentTarget).setPointerCapture?.(event.pointerId)
    } catch {
      // A synthetic pointer has no active pointer to capture; the drag still follows the handle's own events.
    }
    flushKey()
    drag.current = {
      pointerId: event.pointerId,
      origin: axis === 'width' ? event.clientX : event.clientY,
      start: latest.current.measure?.() ?? value,
      last: null,
    }
    setDocumentDragging(true, axis)
    setDragging(true)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (current === null || event.pointerId !== current.pointerId) return
    const delta = (axis === 'width' ? event.clientX : event.clientY) - current.origin
    const result = dragSize({ start: current.start, delta, sign, min, max, collapse: latest.current.onCollapse !== undefined })
    if (result.kind === 'collapse') {
      endDrag(event.currentTarget, false)
      latest.current.onCollapse?.()
      return
    }
    current.last = result.size
    latest.current.onResize(result.size)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (pending.current !== null) clearTimeout(pending.current.timer)
      pending.current = null
      latest.current.onReset()
      return
    }
    const base = pending.current?.size ?? value
    const size = keySize({ key: event.key, shift: event.shiftKey, axis, sign, value: base, min, max })
    if (size === null) return
    event.preventDefault()
    if (pending.current !== null) clearTimeout(pending.current.timer)
    pending.current = { size, timer: setTimeout(flushKey, KEY_COMMIT_DELAY_MS) }
    latest.current.onResize(size)
  }

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === 'width' ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      data-resize-id={id}
      data-resizing={dragging ? '' : undefined}
      className={cx(styles['handle'], axis === 'width' ? styles['width'] : styles['height'], className)}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => { endDrag(event.currentTarget, true) }}
      onPointerCancel={(event) => { endDrag(event.currentTarget, true) }}
      onDoubleClick={() => { latest.current.onReset() }}
      onKeyDown={onKeyDown}
      onBlur={flushKey}
    />
  )
}
