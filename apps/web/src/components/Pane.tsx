import type { CSSProperties } from 'react'
import type { PaneProps, PluginPaneId } from '@mishu/plugin-client'
import { cx } from '../lib/cx.ts'
import { LAYOUT_SPECS } from '../lib/layout.ts'
import { usePane } from '../state/usePane.ts'
import { ResizeHandle } from './ResizeHandle.tsx'
import styles from './Pane.module.css'

const LABELS: Record<PluginPaneId, string> = { paperRuns: 'Resize runs list' }

export function Pane({ id, className, children }: PaneProps) {
  const pane = usePane(id)
  const spec = LAYOUT_SPECS[id]
  const width = { '--pane-w': `${String(pane.size)}px` } as CSSProperties
  return (
    <div className={cx(styles['pane'], className)} style={width}>
      {children}
      <ResizeHandle
        id={id}
        axis="width"
        label={LABELS[id]}
        value={pane.size}
        min={spec.min}
        max={spec.max}
        sign={1}
        className={styles['edge']}
        onResize={pane.resize}
        onCommit={pane.commit}
        onReset={pane.reset}
      />
    </div>
  )
}
