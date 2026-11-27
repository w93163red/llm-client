import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import { LAYOUT_SPECS, outerMax, overlayMax, placeOuter } from '../lib/layout.ts'
import type { OuterPlacement } from '../lib/layout.ts'
import { useLayout } from '../state/layout.tsx'
import { useElementSize } from '../state/useElementSize.ts'
import { usePane } from '../state/usePane.ts'
import { ResizeHandle } from './ResizeHandle.tsx'
import styles from './App.module.css'

export interface AppFrameProps {
  readonly sidebarOpen: boolean
  readonly panelShown: boolean
  readonly onCloseSidebar: () => void
  readonly onClosePanel: () => void
  readonly children: ReactNode
}

function railWidth(app: HTMLElement): number {
  const parsed = Number.parseFloat(getComputedStyle(app).getPropertyValue('--rail-w'))
  return Number.isFinite(parsed) ? parsed : 0
}

type OuterId = 'sidebar' | 'panel'

function floatingNeighbor(id: OuterId, placed: OuterPlacement): number | null {
  if (id === 'sidebar') return placed.panelOverlay && placed.panel !== null ? LAYOUT_SPECS.panel.min : null
  if (placed.sidebarOverlay) return placed.sidebar === null ? null : LAYOUT_SPECS.sidebar.min
  return placed.sidebar
}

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
  const measured = app > 0
  const placed = measured ? placeOuter({ app, rail, ...wanted }) : { ...wanted, sidebarOverlay: false, panelOverlay: false }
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
  const bound = (id: OuterId) => {
    if (!measured) return LAYOUT_SPECS[id].max
    const overlay = id === 'sidebar' ? placed.sidebarOverlay : placed.panelOverlay
    if (!overlay) return outerMax(id, app, rail, id === 'sidebar' ? gridPanel : gridSidebar)
    return overlayMax(id, app, rail, floatingNeighbor(id, placed))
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
