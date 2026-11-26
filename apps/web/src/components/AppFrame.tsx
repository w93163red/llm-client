import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import { LAYOUT_SPECS, outerMax, overlayMax, placeOuter } from '../lib/layout.ts'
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
  const placed = app > 0 ? placeOuter({ app, rail, ...wanted }) : { ...wanted, sidebarOverlay: false, panelOverlay: false }
  const sidebarWidth = placed.sidebar ?? 0
  const panelWidth = placed.panel ?? 0
  const column = (width: number, overlay: boolean) => `${String(overlay ? 0 : width)}px`
  const sizes = {
    '--sidebar-w': `${String(sidebarWidth)}px`,
    '--panel-w': `${String(panelWidth)}px`,
    '--sidebar-col': column(sidebarWidth, placed.sidebarOverlay),
    '--panel-col': column(panelWidth, placed.panelOverlay),
  } as CSSProperties
  const gridSidebar = placed.sidebarOverlay ? null : placed.sidebar
  const gridPanel = placed.panelOverlay ? null : placed.panel
  const bound = (id: 'sidebar' | 'panel') => {
    if (app <= 0) return LAYOUT_SPECS[id].max
    const overlay = id === 'sidebar' ? placed.sidebarOverlay : placed.panelOverlay
    if (!overlay) return outerMax(id, app, rail, id === 'sidebar' ? gridPanel : gridSidebar)
    // A floating pane leaves its floating neighbor its minimum, so their buttons stay reachable.
    const neighbor = id === 'panel' ? (placed.sidebarOverlay ? (placed.sidebar === null ? null : LAYOUT_SPECS.sidebar.min) : gridSidebar) : placed.panelOverlay && placed.panel !== null ? LAYOUT_SPECS.panel.min : null
    return overlayMax(id, app, rail, neighbor)
  }

  return (
    <div ref={root} className={cx(styles['app'], !ready && styles['pending'])} style={sizes} data-sidebar-overlay={placed.sidebarOverlay ? '' : undefined} data-panel-overlay={placed.panelOverlay ? '' : undefined}>
      {children}
      {sidebarOpen && (
        <ResizeHandle
          id="sidebar"
          axis="width"
          label="Resize sessions sidebar"
          value={sidebarWidth}
          min={LAYOUT_SPECS.sidebar.min}
          max={bound('sidebar')}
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
          max={bound('panel')}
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
