import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import { useModelPickerRequest } from '../lib/model-picker.ts'
import styles from './SettingsPopover.module.css'

export interface SettingsNav {
  readonly page: string | null
  readonly go: (page: string) => void
  readonly back: () => void
  readonly close: () => void
}

export interface SettingsPopoverProps {
  readonly trigger: ReactNode
  readonly triggerTestId: string
  readonly triggerLabel: string
  readonly triggerTitle?: string
  readonly popoverTestId: string
  readonly popoverLabel?: string
  readonly placement: 'above' | 'composer'
  readonly disabled?: boolean
  readonly modelPage?: string
  readonly children: (nav: SettingsNav) => ReactNode
}

const NAV = '[data-nav]:not(:disabled)'

export function SettingsPopover({ trigger, triggerTestId, triggerLabel, triggerTitle, popoverTestId, popoverLabel = 'Settings', placement, disabled = false, modelPage, children }: SettingsPopoverProps) {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const cameFrom = useRef<string | null>(null)

  const close = (restoreFocus: boolean) => {
    setOpen(false)
    setPage(null)
    if (restoreFocus) button.current?.focus()
  }
  const go = (next: string) => {
    cameFrom.current = null
    setPage(next)
  }
  const back = () => {
    cameFrom.current = page
    setPage(null)
  }

  useModelPickerRequest(modelPage !== undefined && !disabled, () => {
    cameFrom.current = null
    setOpen(true)
    setPage(modelPage ?? null)
  })

  useEffect(() => {
    if (!open) return undefined
    const away = (event: PointerEvent) => {
      if (root.current !== null && event.target instanceof Node && !root.current.contains(event.target)) close(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (page === null) close(true)
      else back()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  })

  useEffect(() => {
    if (!open || panel.current === null) return
    const returned = cameFrom.current === null ? null : panel.current.querySelector<HTMLElement>(`[data-row="${CSS.escape(cameFrom.current)}"]`)
    const first = panel.current.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current.querySelector<HTMLElement>(NAV)
    const target = returned ?? first
    target?.focus()
  }, [open, page])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const targets = [...event.currentTarget.querySelectorAll<HTMLElement>(NAV)]
    if (targets.length === 0) return
    event.preventDefault()
    const active = document.activeElement
    const at = active instanceof HTMLElement ? targets.indexOf(active) : -1
    const step = event.key === 'ArrowDown' ? 1 : -1
    targets[at === -1 ? (step === 1 ? 0 : targets.length - 1) : (at + step + targets.length) % targets.length]?.focus()
  }

  return (
    <div className={cx(styles['slot'], placement === 'composer' && styles['composer'])} ref={root}>
      <button
        ref={button}
        type="button"
        className={cx(styles['trigger'], open && styles['open'])}
        aria-label={triggerLabel}
        title={triggerTitle}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        data-testid={triggerTestId}
        onClick={() => {
          if (open) close(false)
          else {
            cameFrom.current = null
            setOpen(true)
          }
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={panel}
          className={styles['panel']}
          role="dialog"
          aria-label={popoverLabel}
          data-testid={popoverTestId}
          onKeyDown={onKeyDown}
        >
          {children({ page, go, back, close: () => { close(true) } })}
        </div>
      )}
    </div>
  )
}
