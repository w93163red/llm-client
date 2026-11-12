import { Trash2 } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { deleteBlocker } from '../sessions/remove.ts'
import styles from './DeleteSessionButton.module.css'

export interface DeleteSessionButtonProps {
  session: SessionView
  onDelete: (session: SessionView) => void
  className?: string | undefined
}

export function DeleteSessionButton({ session, onDelete, className }: DeleteSessionButtonProps) {
  const blocker = deleteBlocker(session)
  const label = `Delete ${session.title}`
  return (
    <span className={cx(styles['wrap'], className)} title={blocker ?? label}>
      <button
        type="button"
        className={styles['btn']}
        aria-label={label}
        data-testid="delete-session"
        {...(blocker === null ? {} : { 'data-reason': blocker })}
        disabled={blocker !== null}
        onClick={() => { onDelete(session) }}
      >
        <Trash2 />
      </button>
    </span>
  )
}
