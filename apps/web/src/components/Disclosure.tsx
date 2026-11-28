import { ChevronDown } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import styles from './Disclosure.module.css'

export interface DisclosureProps {
  icon: LucideIcon
  title: string
  summary?: ReactNode
  meta?: ReactNode
  counts?: { added: number; removed: number }
  end?: ReactNode
  open: boolean
  onToggle: () => void
  tone?: 'running' | 'stopped' | 'error' | undefined
  expandable: boolean
  testId?: string
  status?: string
  children?: ReactNode
}

export function Disclosure({ icon: Icon, title, summary, meta, counts, end, open, onToggle, tone, expandable, testId, status, children }: DisclosureProps) {
  const shimmer = tone === 'running' ? styles['shimmer'] : undefined
  return (
    <div className={styles['wrap']} data-testid={testId} data-status={status}>
      <div className={cx(styles['row'], open && styles['open'], tone === 'stopped' && styles['stopped'], tone === 'error' && styles['error'])}>
        <button type="button" className={styles['main']} aria-expanded={expandable ? open : undefined} onClick={expandable ? onToggle : undefined}>
          <span className={styles['lead']}>
            <Icon className={styles['icon']} />
            {expandable && <ChevronDown className={styles['chev']} />}
          </span>
          <span className={cx(styles['title'], summary !== undefined && styles['paired'], shimmer)} title={title}>{title}</span>
          {summary !== undefined && <span className={styles['dot']} />}
          {summary !== undefined && <span className={cx(styles['summary'], shimmer)}>{summary}</span>}
          {meta !== undefined && <span className={styles['meta']}>{meta}</span>}
          {counts !== undefined && (
            <span className={styles['counts']}>
              <span className={styles['add']}>{`+${String(counts.added)}`}</span> <span className={styles['del']}>{`−${String(counts.removed)}`}</span>
            </span>
          )}
        </button>
        {end !== undefined && <span className={styles['end']}>{end}</span>}
      </div>
      {open && children !== undefined && <div className={styles['body']}>{children}</div>}
    </div>
  )
}
