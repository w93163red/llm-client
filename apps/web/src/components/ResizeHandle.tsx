import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import type { LayoutId } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { dragSize, keySize } from '../lib/layout.ts'
import type { DeltaSign, LayoutAxis } from '../lib/layout.ts'
import styles from './ResizeHandle.module.css'

export const KEY_COMMIT_DELAY_MS = 250

export interface ResizeHandleProps {
  id: LayoutId
  axis: LayoutAxis
  label: string
  value: number
  min: number
  max: number
  sign: DeltaSign
  measure?: () => number
  onResize: (px: number) => void
  onCommit: (px: number) => void
  onReset: () => void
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

function capturePointer(target: HTMLElement, pointerId: number) {
  try {
    target.setPointerCapture(pointerId)
  } catch {
    return false
  }
  return true
}

function releasePointer(target: HTMLElement, pointerId: number) {
  try {
    target.releasePointerCapture(pointerId)
  } catch {
    return false
  }
  return true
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
    releasePointer(target, current.pointerId)
    if (commit && current.last !== null) latest.current.onCommit(current.last)
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current !== null) return
    event.currentTarget.focus({ preventScroll: true })
    capturePointer(event.currentTarget, event.pointerId)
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
