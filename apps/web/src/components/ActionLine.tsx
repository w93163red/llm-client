import { MousePointerClick } from 'lucide-react'
import type { ActionLine as ActionLineText } from '@mishu/protocol'
import styles from './ActionLine.module.css'

export function ActionLine({ line, anchor }: { line: ActionLineText; anchor: string }) {
  return (
    <div className={styles['row']} data-testid="a2ui-action-line" data-anchor={anchor}>
      <MousePointerClick aria-hidden />
      <span className={styles['headline']}>{line.headline}</span>
      {line.detail !== '' && <span className={styles['detail']} title={line.detail}>{line.detail}</span>}
    </div>
  )
}
