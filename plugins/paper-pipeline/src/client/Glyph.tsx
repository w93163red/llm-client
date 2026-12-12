import type { ActState, GlyphKind } from './lanes.ts'
import { cx } from './cx.ts'
import styles from './lanes.module.css'

export interface MarkProps {
  readonly kind: GlyphKind
  readonly state: ActState
  readonly count?: number
  readonly score?: number
}

const SHIELD = 'M0 -9.5L7.5 -6.8V-1.2C7.5 3.2 4 6.8 0 8.5C-4 6.8 -7.5 3.2 -7.5 -1.2V-6.8Z'

const STATE_CLASS: Readonly<Record<ActState, string | undefined>> = { done: styles['sDone'], now: styles['sNow'], next: styles['sNext'], stopped: styles['sStopped'] }

export function Mark({ kind, state, count = 1, score }: MarkProps) {
  return (
    <g className={cx(styles['mark'], STATE_CLASS[state], kind === 'error' && styles['kError'], kind === 'wait' && styles['kWait'])} data-mark={state}>
      <circle className={styles['ring']} r={12} data-testid="mark-ring" />
      <g className={styles['glyph']}>
        {kind === 'start' && (
          <>
            <circle className={styles['fill']} r={8} />
            <path className={styles['inkFill']} d="M-2.2 -3.4L3.6 0L-2.2 3.4Z" />
          </>
        )}
        {kind === 'artifact' && (
          <>
            <rect className={styles['fill']} x={-6.5} y={-7.5} width={13} height={15} rx={3.5} />
            <path className={styles['inkLine']} d="M-3 -2.5H3M-3 0.5H3M-3 3.5H0.5" />
          </>
        )}
        {kind === 'verdict' && (
          <>
            <path className={styles['fill']} d={SHIELD} />
            {score === undefined ? <path className={styles['inkLine']} d="M-3.2 -0.4L-0.9 2L3.4 -3" /> : <text className={styles['num']} y={-0.5}>{String(score)}</text>}
          </>
        )}
        {kind === 'wait' && (
          <>
            <circle className={styles['fill']} r={8} />
            <path className={styles['inkLine']} d="M-2.2 -3.2V3.2M2.2 -3.2V3.2" />
          </>
        )}
        {kind === 'error' && (
          <>
            <circle className={styles['fill']} r={8} />
            <path className={styles['inkLine']} d="M0 -4V0.8" />
            <circle className={styles['inkFill']} cx={0} cy={4} r={1.1} />
          </>
        )}
      </g>
      {count > 1 && (
        <g className={styles['badgeG']}>
          <circle className={styles['badge']} cx={9} cy={-9} r={6.5} />
          <text className={styles['badgeNum']} x={9} y={-9}>{String(count)}</text>
        </g>
      )}
    </g>
  )
}
