import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog'
import { useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { cn } from '../lib/utils.ts'
import { AlertDialog, AlertDialogOverlay, AlertDialogPortal, AlertDialogTitle } from './ui/alert-dialog.tsx'
import { Dialog as UiDialog, DialogContent, DialogTitle } from './ui/dialog.tsx'
import styles from './Dialog.module.css'

export { styles as dialogStyles }

const FRAME = 'flex max-h-[76vh] w-full max-w-[520px] flex-col gap-2.5 overflow-y-auto rounded-xl p-5 sm:max-w-[520px]'
const ALERT_FRAME = 'group/alert-dialog-content fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/5 outline-none dark:ring-foreground/10'
const TITLE = 'text-base leading-snug font-semibold [overflow-wrap:anywhere]'

export interface DialogProps {
  title: string
  titleId: string
  testId: string
  busy: boolean
  onClose: () => void
  children: ReactNode
  alert?: boolean
  initialFocus?: RefObject<HTMLElement | null>
}

export function Dialog({ title, titleId, testId, busy, onClose, children, alert = false, initialFocus }: DialogProps) {
  const frame = useRef<HTMLDivElement>(null)
  const actions = useRef<AlertDialogPrimitive.Root.Actions>(null)
  const focus = () => initialFocus?.current ?? frame.current?.querySelector<HTMLElement>('[data-autofocus]') ?? true
  const onOpenChange = (open: boolean, details: { cancel: () => void }) => {
    if (open) return
    if (busy) details.cancel()
    else onClose()
  }

  if (alert) {
    return (
      <AlertDialog open onOpenChange={onOpenChange} actionsRef={actions}>
        <AlertDialogPortal>
          <AlertDialogOverlay onClick={(event) => { if (event.target === event.currentTarget) actions.current?.close() }} />
          <AlertDialogPrimitive.Popup ref={frame} className={cn(ALERT_FRAME, FRAME)} data-testid={testId} initialFocus={focus}>
            <AlertDialogTitle id={titleId} className={TITLE}>{title}</AlertDialogTitle>
            {children}
          </AlertDialogPrimitive.Popup>
        </AlertDialogPortal>
      </AlertDialog>
    )
  }

  return (
    <UiDialog open onOpenChange={onOpenChange}>
      <DialogContent ref={frame} showCloseButton={false} className={FRAME} data-testid={testId} initialFocus={focus}>
        <DialogTitle id={titleId} className={TITLE}>{title}</DialogTitle>
        {children}
      </DialogContent>
    </UiDialog>
  )
}
