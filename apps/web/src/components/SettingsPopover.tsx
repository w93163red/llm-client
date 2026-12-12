import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { useModelPickerRequest } from '../lib/model-picker.ts'
import { cn } from '../lib/utils.ts'
import { Button } from './ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx'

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
  const panel = useRef<HTMLDivElement | null>(null)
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
      if (!(event.target instanceof Node)) return
      if (panel.current?.contains(event.target) === true || button.current?.contains(event.target) === true) return
      close(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (page === null) close(true)
      else back()
    }
    document.addEventListener('pointerdown', away)
    // Base UI's own Escape handler stops the event before a bubbling listener sees it.
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape, true)
    }
  })

  const focusStart = useCallback((node: HTMLElement) => {
    const returned = cameFrom.current === null ? null : node.querySelector<HTMLElement>(`[data-row="${CSS.escape(cameFrom.current)}"]`)
    const first = node.querySelector<HTMLElement>('[data-autofocus]') ?? node.querySelector<HTMLElement>(NAV)
    ;(returned ?? first)?.focus()
  }, [])
  const mounted = useCallback((node: HTMLDivElement | null) => {
    panel.current = node
    if (node !== null) focusStart(node)
  }, [focusStart])

  useEffect(() => {
    if (open && panel.current !== null) focusStart(panel.current)
  }, [open, page, focusStart])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    const targets = [...event.currentTarget.querySelectorAll<HTMLElement>(NAV)]
    if (targets.length === 0) return
    event.preventDefault()
    const active = document.activeElement
    const at = active instanceof HTMLElement ? targets.indexOf(active) : -1
    const step = event.key === 'ArrowDown' ? 1 : -1
    targets[at === -1 ? (step === 1 ? 0 : targets.length - 1) : (at + step + targets.length) % targets.length]?.focus()
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (details.reason !== 'trigger-press') return
        if (next) {
          cameFrom.current = null
          setOpen(true)
        } else close(false)
      }}
    >
      <PopoverTrigger
        ref={button}
        render={<Button variant="ghost" size="sm" />}
        className="h-7 max-w-full min-w-0 shrink gap-1.5 rounded-xl px-2 text-[13px] font-medium whitespace-nowrap text-muted-foreground aria-expanded:text-foreground max-[520px]:gap-1 max-[520px]:px-1"
        aria-label={triggerLabel}
        title={triggerTitle}
        disabled={disabled}
        data-testid={triggerTestId}
      >
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        ref={mounted}
        side="top"
        align={placement === 'composer' ? 'start' : 'end'}
        sideOffset={6}
        initialFocus={false}
        finalFocus={false}
        className={cn('max-h-[min(360px,50vh)] gap-0.5 overflow-y-auto rounded-2xl p-1.5', placement === 'composer' ? 'w-[min(380px,calc(100vw-2rem))]' : 'w-[300px] max-w-[calc(100vw-2rem)]')}
        aria-label={popoverLabel}
        data-testid={popoverTestId}
        onKeyDown={onKeyDown}
      >
        {children({ page, go, back, close: () => { close(true) } })}
      </PopoverContent>
    </Popover>
  )
}
