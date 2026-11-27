import { Check, Copy, Pencil, RotateCcw, Undo2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { UserBlock } from '../conversation/reducer.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import { useMessageActions } from '../state/message-actions.tsx'
import type { MessageActions } from '../state/message-actions.tsx'
import styles from './MessageBar.module.css'

interface BarButtonProps {
  readonly testId: string
  readonly label: string
  readonly icon: LucideIcon
  readonly reason?: string | undefined
  readonly onClick: () => void
}

function BarButton({ testId, label, icon: Icon, reason, onClick }: BarButtonProps) {
  return (
    <button
      type="button"
      className={styles['btn']}
      data-testid={testId}
      aria-label={label}
      aria-disabled={reason !== undefined}
      title={reason ?? label}
      onClick={() => { if (reason === undefined) onClick() }}
    >
      <Icon aria-hidden="true" />
    </button>
  )
}

function CopyButton({ text, actions }: { text: string; actions: MessageActions }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => { setCopied(false) }, 1200)
    return () => { clearTimeout(timer) }
  }, [copied])
  return (
    <BarButton
      testId="msg-copy"
      label={copied ? 'Copied' : 'Copy message'}
      icon={copied ? Check : Copy}
      onClick={() => {
        actions.copy(text)
        setCopied(true)
      }}
    />
  )
}

export function UserBar({ block }: { block: UserBlock }) {
  const actions = useMessageActions()
  if (actions === null) return null
  return (
    <span className={styles['bar']} data-testid="user-bar">
      <CopyButton text={block.text} actions={actions} />
      <BarButton testId="msg-edit" label="Edit message" icon={Pencil} reason={actions.blocked} onClick={() => { actions.startEdit(block.id) }} />
      <BarButton testId="msg-rewind" label="Rewind to before this message" icon={Undo2} reason={actions.blocked} onClick={() => { actions.rewind({ id: block.id, snapshot: block.snapshot === true }) }} />
    </span>
  )
}

export function ReplyBar({ text, point }: { text: string; point: RetryPoint }) {
  const actions = useMessageActions()
  if (actions === null) return null
  return (
    <span className={styles['bar']} data-testid="reply-bar">
      <BarButton testId="msg-retry" label="Retry" icon={RotateCcw} reason={actions.blocked} onClick={() => { actions.retry(point) }} />
      <CopyButton text={text} actions={actions} />
    </span>
  )
}
