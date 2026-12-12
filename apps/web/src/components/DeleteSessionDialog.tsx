import { useRef, useState } from 'react'
import type { SessionView } from '@mishu/protocol'
import { Dialog } from './Dialog.tsx'
import { AlertDialogDescription } from './ui/alert-dialog.tsx'
import { Button } from './ui/button.tsx'

export const DELETE_TIMEOUT_MS = 15_000

function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error('The server did not answer in time. Check the list before you try again.')) }, ms)
    work.then(resolve, reject).finally(() => { clearTimeout(timer) })
  })
}

export interface DeleteSessionDialogProps {
  session: SessionView
  onConfirm: (session: SessionView) => Promise<void>
  onCancel: () => void
}

export function DeleteSessionDialog({ session, onConfirm, onCancel }: DeleteSessionDialogProps) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  const confirm = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await withTimeout(onConfirm(session), DELETE_TIMEOUT_MS)
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'The server refused to delete the session.')
      setBusy(false)
    }
  }

  return (
    <Dialog alert title={`Delete "${session.title}"?`} titleId="delete-session-title" testId="delete-dialog" busy={busy} onClose={onCancel} initialFocus={cancel}>
      <AlertDialogDescription id="delete-session-body" className="text-[13px]/5">
        The transcript, its attached images and its terminals are removed from this computer. This cannot be undone.
      </AlertDialogDescription>
      {failure !== null && <div className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs/[17px] text-destructive" role="alert" data-testid="delete-error">{failure}</div>}
      <div className="mt-1.5 flex justify-end gap-2">
        <Button ref={cancel} variant="outline" data-testid="delete-cancel" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button variant="destructive" data-testid="delete-confirm" disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Deleting' : 'Delete'}
        </Button>
      </div>
    </Dialog>
  )
}
