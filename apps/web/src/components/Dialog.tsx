import { useEffect, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import styles from './Dialog.module.css'

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href]'

export { styles as dialogStyles }

export interface DialogProps {
  title: string
  titleId: string
  testId: string
  busy: boolean
  onClose: () => void
  children: ReactNode
}

export function Dialog({ title, titleId, testId, busy, onClose, children }: DialogProps) {
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const before = document.activeElement
    const first = frame.current?.querySelector<HTMLElement>('[data-autofocus]') ?? frame.current?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus({ preventScroll: true })
    return () => {
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !busy) {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || frame.current === null) return
    const stops = [...frame.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const first = stops[0]
    const last = stops.at(-1)
    if (first === undefined || last === undefined) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className={styles['mask']} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <div ref={frame} className={styles['dialog']} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={testId} onKeyDown={onKeyDown}>
        <h2 id={titleId} className={styles['title']}>{title}</h2>
        {children}
      </div>
    </div>
  )
}
