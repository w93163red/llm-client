import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import { fitWidths, LAYOUT_SPECS, outerMax } from '../lib/layout.ts'
import { useLayout } from '../state/layout.tsx'
import { useElementSize } from '../state/useElementSize.ts'
import { usePane } from '../state/usePane.ts'
import { ResizeHandle } from './ResizeHandle.tsx'
import styles from './App.module.css'

export interface AppFrameProps {
  readonly sidebarOpen: boolean
  /** True while the side panel is on screen, which needs a session and no full-page view. */
  readonly panelShown: boolean
  readonly onCloseSidebar: () => void
  readonly onClosePanel: () => void
  readonly children: ReactNode
}

function railWidth(app: HTMLElement): number {
  const parsed = Number.parseFloat(getComputedStyle(app).getPropertyValue('--rail-w'))
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * The grid that holds the rail, sidebar, main column and side panel. It owns the two outer widths so a drag re-renders only this frame, not the app inside it.
 */
export function AppFrame({ sidebarOpen, panelShown, onCloseSidebar, onClosePanel, children }: AppFrameProps) {
  const root = useRef<HTMLDivElement>(null)
  const { ready } = useLayout()
  const sidebar = usePane('sidebar')
  const panel = usePane('panel')
  const { width: app } = useElementSize(() => root.current)
  const [rail, setRail] = useState(0)

  useLayoutEffect(() => {
    if (root.current !== null) setRail(railWidth(root.current))
  }, [app])

  const wanted = { sidebar: sidebarOpen ? sidebar.size : null, panel: panelShown ? panel.size : null }
  // Where layout does not exist (width 0) there is nothing to fit against.
  const fitted = app > 0 ? fitWidths({ app, rail, ...wanted }) : wanted
  const sidebarWidth = fitted.sidebar ?? 0
  const panelWidth = fitted.panel ?? 0
  const sizes = { '--sidebar-w': `${String(sidebarWidth)}px`, '--panel-w': `${String(panelWidth)}px` } as CSSProperties
  const bound = (id: 'sidebar' | 'panel', other: number | null) => (app > 0 ? outerMax(id, app, rail, other) : LAYOUT_SPECS[id].max)

  return (
    <div ref={root} className={cx(styles['app'], !ready && styles['pending'])} style={sizes}>
      {children}
      {sidebarOpen && (
        <ResizeHandle
          id="sidebar"
          axis="width"
          label="Resize sessions sidebar"
          value={sidebarWidth}
          min={LAYOUT_SPECS.sidebar.min}
          max={bound('sidebar', fitted.panel)}
          sign={1}
          className={styles['sidebarHandle']}
          onResize={sidebar.resize}
          onCommit={sidebar.commit}
          onReset={sidebar.reset}
          onCollapse={() => {
            sidebar.cancel()
            onCloseSidebar()
          }}
        />
      )}
      {panelShown && (
        <ResizeHandle
          id="panel"
          axis="width"
          label="Resize side panel"
          value={panelWidth}
          min={LAYOUT_SPECS.panel.min}
          max={bound('panel', fitted.sidebar)}
          sign={-1}
          className={styles['panelHandle']}
          onResize={panel.resize}
          onCommit={panel.commit}
          onReset={panel.reset}
          onCollapse={() => {
            panel.cancel()
            onClosePanel()
          }}
        />
      )}
    </div>
  )
}
