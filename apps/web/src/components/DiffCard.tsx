import { FilePenLine } from 'lucide-react'
import type { FileDiff } from '../conversation/derive.ts'
import { cx } from '../lib/cx.ts'
import styles from './DiffCard.module.css'

export function DiffLines({ diff, limit }: { diff: FileDiff; limit?: number }) {
  const shown = limit === undefined ? diff.lines : diff.lines.slice(0, limit)
  return (
    <>
      {shown.map((line, index) => (
        <div key={`${line.kind}-${String(line.line)}-${String(index)}`} className={cx(styles['line'], styles[line.kind])}>
          <span className={styles['ln']}>{line.line}</span>
          <span className={styles['sign']}>{line.kind === 'add' ? '+' : '-'}</span>
          {line.text}
        </div>
      ))}
      {shown.length < diff.lines.length && <div className={styles['gap']}>{`⋯ ${String(diff.lines.length - shown.length)} more lines`}</div>}
    </>
  )
}

export function DiffCard({ diff }: { diff: FileDiff }) {
  return (
    <div className={styles['card']}>
      <div className={styles['head']}>
        <FilePenLine />
        <span className={styles['path']}>{diff.path}</span>
        <span className={styles['addCount']}>{`+${String(diff.added)}`}</span>
        <span className={styles['delCount']}>{`−${String(diff.removed)}`}</span>
      </div>
      <div className={styles['body']}>
        <DiffLines diff={diff} />
      </div>
    </div>
  )
}
