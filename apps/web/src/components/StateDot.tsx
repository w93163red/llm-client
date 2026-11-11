import type { DotKind } from '../sessions/dots.ts'
import { cx } from '../lib/cx.ts'
import styles from './StateDot.module.css'

const LABELS: Record<DotKind, string> = {
  ongoing: 'Running',
  warn: 'Needs you',
  error: 'Failed',
  done: 'Finished, not opened yet',
  idle: 'Idle',
}

export function StateDot({ kind }: { kind: DotKind }) {
  return <span className={cx(styles['dot'], styles[kind])} role="img" aria-label={LABELS[kind]} />
}
