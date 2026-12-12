import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import { LAYOUT_SPECS, outerMax, overlayMax, placeOuter, squeezeOuter } from '../lib/layout.ts'
import type { OuterId, OuterPlacement } from '../lib/layout.ts'
import { useLayout } from '../state/layout.tsx'
import { useElementSize } from '../state/useElementSize.ts'
import { usePane } from '../state/usePane.ts'
import { ResizeHandle } from './ResizeHandle.tsx'
import styles from './App.module.css'

export interface AppFrameProps {
  readonly sidebarOpen: boolean
  readonly panelShown: boolean
  readonly onCloseSidebar: () => void
  readonly onSidebarDocked: () => void
  readonly onClosePanel: () => void
  readonly children: ReactNode
}

function railWidth(app: HTMLElement): number {
  const parsed = Number.parseFloat(getComputedStyle(app).getPropertyValue('--rail-w'))
  return Number.isFinite(parsed) ? parsed : 0
}

function floatingNeighbor(id: OuterId, placed: OuterPlacement): number | null {
  if (id === 'sidebar') return placed.panelOverlay && placed.panel !== null ? LAYOUT_SPECS.panel.min : null
  if (placed.sidebarOverlay) return placed.sidebar === null ? null : LAYOUT_SPECS.sidebar.min
  return placed.sidebar
}

export function AppFrame({ sidebarOpen, panelShown, onCloseSidebar, onSidebarDocked, onClosePanel, children }: AppFrameProps) {
  const root = useRef<HTMLDivElement>(null)
  const { ready } = useLayout()
  const sidebar = usePane('sidebar')
  const panel = usePane('panel')
  const { width: app } = useElementSize(() => root.current)
  const [rail, setRail] = useState(0)

  useLayoutEffect(() => {
    if (root.current !== null) setRail(railWidth(root.current))
  }, [app])

  const dockable = app > 0 && !placeOuter({ app, rail, sidebar: sidebar.size, panel: null }).sidebarOverlay
  useEffect(() => {
    if (dockable) onSidebarDocked()
  }, [dockable, onSidebarDocked])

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

  const panes = { sidebar, panel }
  const gridWidth = { sidebar: gridSidebar, panel: gridPanel }
  const squeezeFor = (id: OuterId, px: number) => {
    const other: OuterId = id === 'sidebar' ? 'panel' : 'sidebar'
    const saved = panes[other].saved
    if (!measured || gridWidth[id] === null || gridWidth[other] === null || saved === 'auto') return { other, size: px, neighbor: null }
    return { other, ...squeezeOuter({ id, requested: px, app, rail, neighbor: saved }) }
  }
  const resizeWith = (id: OuterId) => (px: number) => {
    const { other, size, neighbor } = squeezeFor(id, px)
    panes[id].resize(size)
    if (neighbor === null) return
    if (neighbor === panes[other].saved) panes[other].cancel()
    else panes[other].resize(neighbor)
  }
  const commitWith = (id: OuterId) => (px: number) => {
    const { other, size, neighbor } = squeezeFor(id, px)
    panes[id].commit(size)
    if (neighbor === null) return
    if (neighbor === panes[other].saved) panes[other].cancel()
    else panes[other].commit(neighbor)
  }

  return (
    <div ref={root} className={cx(styles['app'], 'bg-background', !ready && styles['pending'])} style={sizes} data-sidebar-overlay={placed.sidebarOverlay ? '' : undefined} data-panel-overlay={placed.panelOverlay ? '' : undefined}>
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
          onResize={resizeWith('sidebar')}
          onCommit={commitWith('sidebar')}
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
          onResize={resizeWith('panel')}
          onCommit={commitWith('panel')}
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
