import { useEffect, useRef, useState } from 'react'
import type { SessionView } from '@mishu/protocol'
import styles from './DeleteSessionDialog.module.css'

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

  useEffect(() => {
    const before = document.activeElement
    cancel.current?.focus()
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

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
    <div className={styles['mask']} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
      <div
        className={styles['dialog']}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-session-title"
        aria-describedby="delete-session-body"
        data-testid="delete-dialog"
        onKeyDown={(event) => { if (event.key === 'Escape' && !busy) onCancel() }}
      >
        <h2 id="delete-session-title" className={styles['title']}>{`Delete "${session.title}"?`}</h2>
        <p id="delete-session-body" className={styles['body']}>
          The transcript, its attached images and its terminals are removed from this computer. This cannot be undone.
        </p>
        {failure !== null && <div className={styles['failure']} role="alert" data-testid="delete-error">{failure}</div>}
        <div className={styles['actions']}>
          <button ref={cancel} type="button" className={styles['cancel']} data-testid="delete-cancel" disabled={busy} onClick={onCancel}>Cancel</button>
          <button type="button" className={styles['confirm']} data-testid="delete-confirm" disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Deleting' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  )
}
