import type { LayoutId } from '@mishu/protocol'

export type LayoutAxis = 'width' | 'height'

export interface LayoutSpec {
  readonly axis: LayoutAxis
  /** 'auto' means the pane sizes itself to its content until the user drags it. */
  readonly default: number | 'auto'
  readonly min: number
  /** A static ceiling. The call site tightens it at drag time from the container size. */
  readonly max: number
  /** Dragging this far below the minimum closes the pane instead of clamping it. */
  readonly collapse: boolean
}

export const LAYOUT_SPECS: Record<LayoutId, LayoutSpec> = {
  sidebar: { axis: 'width', default: 280, min: 200, max: 480, collapse: true },
  panel: { axis: 'width', default: 380, min: 280, max: 800, collapse: true },
  active: { axis: 'height', default: 'auto', min: 72, max: 600, collapse: false },
  terminal: { axis: 'height', default: 300, min: 120, max: 900, collapse: true },
  peek: { axis: 'height', default: 'auto', min: 48, max: 600, collapse: false },
  settingsNav: { axis: 'width', default: 188, min: 140, max: 320, collapse: false },
  paperRuns: { axis: 'width', default: 240, min: 160, max: 480, collapse: false },
}

export const COLLAPSE_SLACK = 48
export const MAIN_MIN = 360
export const KEY_STEP = 8
export const KEY_STEP_SHIFT = 32

export function clampSize(size: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, size)))
}

export function resolveSize(saved: number | undefined, spec: LayoutSpec): number | 'auto' {
  return saved === undefined ? spec.default : clampSize(saved, spec.min, spec.max)
}

export type DragResult = { readonly kind: 'size'; readonly size: number } | { readonly kind: 'collapse' }

export interface DragInput {
  readonly start: number
  readonly delta: number
  /** +1 when moving the pointer right or down grows the pane, -1 when it shrinks it. */
  readonly sign: 1 | -1
  readonly min: number
  readonly max: number
  readonly collapse: boolean
}

export function dragSize({ start, delta, sign, min, max, collapse }: DragInput): DragResult {
  const raw = start + sign * delta
  if (collapse && raw < min - COLLAPSE_SLACK) return { kind: 'collapse' }
  return { kind: 'size', size: clampSize(raw, min, max) }
}

export interface KeyInput {
  readonly key: string
  readonly shift: boolean
  readonly axis: LayoutAxis
  readonly sign: 1 | -1
  readonly value: number
  readonly min: number
  readonly max: number
}

const GROW_KEY: Record<LayoutAxis, { readonly forward: string; readonly back: string }> = {
  width: { forward: 'ArrowRight', back: 'ArrowLeft' },
  height: { forward: 'ArrowDown', back: 'ArrowUp' },
}

/** The size a key press asks for, or null when the key does not resize this axis. */
export function keySize({ key, shift, axis, sign, value, min, max }: KeyInput): number | null {
  if (key === 'Home') return min
  if (key === 'End') return max
  const step = shift ? KEY_STEP_SHIFT : KEY_STEP
  const { forward, back } = GROW_KEY[axis]
  if (key === forward) return clampSize(value + sign * step, min, max)
  if (key === back) return clampSize(value - sign * step, min, max)
  return null
}

export interface OuterWidths {
  readonly app: number
  readonly rail: number
  /** Null when the pane is closed. */
  readonly sidebar: number | null
  readonly panel: number | null
}

export interface FittedWidths {
  readonly sidebar: number | null
  readonly panel: number | null
}

function budgetOf(app: number, rail: number): number {
  return Math.max(0, app - rail - MAIN_MIN)
}

/** Shrinks the panel first, then the sidebar, so the main column keeps MAIN_MIN. Neither goes below its minimum. */
export function fitWidths({ app, rail, sidebar, panel }: OuterWidths): FittedWidths {
  const budget = budgetOf(app, rail)
  const excess = (sidebar ?? 0) + (panel ?? 0) - budget
  if (excess <= 0) return { sidebar, panel }
  const fittedPanel = panel === null ? null : Math.min(panel, Math.max(LAYOUT_SPECS.panel.min, panel - excess))
  const rest = (sidebar ?? 0) + (fittedPanel ?? 0) - budget
  const fittedSidebar = sidebar === null || rest <= 0 ? sidebar : Math.min(sidebar, Math.max(LAYOUT_SPECS.sidebar.min, sidebar - rest))
  return { sidebar: fittedSidebar, panel: fittedPanel }
}

/** The largest width the dragged outer pane may take while the other one keeps its width. Never below the pane's own minimum. */
export function outerMax(id: 'sidebar' | 'panel', app: number, rail: number, other: number | null): number {
  const spec = LAYOUT_SPECS[id]
  return Math.max(spec.min, Math.min(spec.max, budgetOf(app, rail) - (other ?? 0)))
}

export interface OuterPlacement {
  /** The width the sidebar shows at, or null when it is closed. */
  readonly sidebar: number | null
  readonly panel: number | null
  /** True when the pane floats over the main column instead of taking a grid column. */
  readonly sidebarOverlay: boolean
  readonly panelOverlay: boolean
}

/**
 * Where the two outer panes go. They keep their minimum widths only while the main column keeps MAIN_MIN.
 * The panel yields first: when the sidebar at its minimum plus MAIN_MIN leave it less than its own minimum, it floats over the right edge of the main column.
 * When even the sidebar's minimum does not fit beside MAIN_MIN, the sidebar floats over the left edge too, and the two share the window side by side.
 * A floating pane is as wide as it wants, within what the window has left. A pane that stays in the grid is fitted by `fitWidths`.
 */
export function placeOuter({ app, rail, sidebar, panel }: OuterWidths): OuterPlacement {
  const room = Math.max(0, app - rail)
  const { sidebar: sidebarSpec, panel: panelSpec } = LAYOUT_SPECS
  const sidebarOverlay = sidebar !== null && room - MAIN_MIN < sidebarSpec.min
  const inGrid = sidebar !== null && !sidebarOverlay ? sidebar : null
  const panelOverlay = panel !== null && room - (inGrid === null ? 0 : sidebarSpec.min) - MAIN_MIN < panelSpec.min
  const fitted = fitWidths({ app, rail, sidebar: inGrid, panel: panelOverlay ? null : panel })
  if (sidebar !== null && panel !== null && sidebarOverlay && panelOverlay) {
    // Two floating panes would cover each other's buttons. The panel takes what the sidebar's minimum leaves, then the sidebar takes what is left of its own width.
    const floatingPanel = Math.max(Math.min(panelSpec.min, room), Math.min(panel, room - sidebarSpec.min))
    return { sidebar: Math.max(Math.min(sidebarSpec.min, room), Math.min(sidebar, room - floatingPanel)), panel: floatingPanel, sidebarOverlay, panelOverlay }
  }
  return {
    sidebar: sidebar === null ? null : sidebarOverlay ? Math.min(sidebar, room) : fitted.sidebar,
    panel: panel === null ? null : panelOverlay ? Math.min(panel, Math.max(0, room - (fitted.sidebar ?? 0))) : fitted.panel,
    sidebarOverlay,
    panelOverlay,
  }
}

/** The largest width a floating pane may take: what the window has left beside the pane that keeps a grid column, or beside the minimum of a floating neighbor. */
export function overlayMax(id: 'sidebar' | 'panel', app: number, rail: number, neighbor: number | null): number {
  const spec = LAYOUT_SPECS[id]
  return Math.max(spec.min, Math.min(spec.max, Math.max(0, app - rail) - (neighbor ?? 0)))
}

export type HeightPaneId = 'active' | 'terminal' | 'peek'

const CONTAINER_CEILING: Record<HeightPaneId, (container: number) => number> = {
  active: (container) => container - 180,
  terminal: (container) => container * 0.7,
  peek: (container) => container * 0.6,
}

/** The tallest a stacked pane may be inside its container. An unmeasured container (0) leaves the static ceiling. */
export function heightMax(id: HeightPaneId, container: number): number {
  const spec = LAYOUT_SPECS[id]
  return container <= 0 ? spec.max : clampSize(CONTAINER_CEILING[id](container), spec.min, spec.max)
}
