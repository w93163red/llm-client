import { FileText, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import styles from './Chips.module.css'

interface ChipProps {
  label: string
  title?: string
  testId: string
  detail?: ReactNode
  fromLeft?: boolean
  onOpen?: () => void
  removeLabel?: string
  onRemove?: () => void
}

export function Chip({ label, title, testId, detail, fromLeft = false, onOpen, removeLabel, onRemove }: ChipProps) {
  const body = (
    <>
      <FileText />
      <span className={cx(styles['label'], fromLeft && styles['fromLeft'])}>
        <bdi>{label}</bdi>
      </span>
      {detail}
    </>
  )
  return (
    <span className={styles['chip']} title={title ?? label} data-testid={testId}>
      {onOpen === undefined ? (
        <span className={styles['body']}>{body}</span>
      ) : (
        <button type="button" className={cx(styles['body'], styles['open'])} onClick={onOpen}>{body}</button>
      )}
      {onRemove !== undefined && (
        <button type="button" className={styles['remove']} aria-label={removeLabel ?? `Remove ${label}`} data-testid={`${testId}-remove`} onClick={onRemove}>
          <X />
        </button>
      )}
    </span>
  )
}

export function MentionStrip({ paths, onRemove }: { paths: readonly string[]; onRemove: (path: string) => void }) {
  if (paths.length === 0) return null
  return (
    <div className={styles['strip']} data-testid="mention-strip">
      {paths.map((path) => (
        <Chip key={path} testId="mention-chip" label={path} fromLeft removeLabel={`Remove mention of ${path}`} onRemove={() => { onRemove(path) }} />
      ))}
    </div>
  )
}
