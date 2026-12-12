import { ChevronDown, LoaderCircle } from 'lucide-react'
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
  const running = tone === 'running'
  const Header = expandable ? 'button' : 'div'
  const StatusIcon = running ? LoaderCircle : Icon
  return (
    <div className={styles['wrap']} data-testid={testId} data-status={status}>
      <div className={cx(styles['row'], open && styles['open'], tone === 'stopped' && styles['stopped'], tone === 'error' && styles['error'])}>
        <Header
          type={expandable ? 'button' : undefined}
          className={styles['main']}
          aria-description={running ? 'Running' : undefined}
          data-disclosure-toggle={expandable ? '' : undefined}
          aria-expanded={expandable ? open : undefined}
          onClick={expandable ? onToggle : undefined}
        >
          <span className={styles['lead']}>
            <StatusIcon className={cx(styles['icon'], running && styles['runningIcon'])} aria-hidden />
            {expandable && <ChevronDown className={styles['chev']} aria-hidden />}
          </span>
          <span className={cx(styles['title'], summary !== undefined && styles['paired'])} title={title}>{title}</span>
          {summary !== undefined && <span className={styles['summary']} data-testid="disclosure-summary">{summary}</span>}
          {meta !== undefined && <span className={styles['meta']}>{meta}</span>}
          {counts !== undefined && (
            <span className={styles['counts']}>
              <span className={styles['add']}>{`+${String(counts.added)}`}</span> <span className={styles['del']}>{`−${String(counts.removed)}`}</span>
            </span>
          )}
        </Header>
        {end !== undefined && <span className={styles['end']}>{end}</span>}
      </div>
      {open && children !== undefined && <div className={styles['body']}>{children}</div>}
    </div>
  )
}
