import type { LayoutId } from '@mishu/protocol'

export type LayoutAxis = 'width' | 'height'
export type DeltaSign = 1 | -1

export interface LayoutSpec {
  readonly axis: LayoutAxis
  readonly default: number | 'auto'
  readonly min: number
  readonly max: number
  readonly collapse: boolean
}

const LAYOUT_PX_LIMIT = 10_000

export const LAYOUT_SPECS: Record<LayoutId, LayoutSpec> = {
  sidebar: { axis: 'width', default: 280, min: 200, max: 480, collapse: true },
  panel: { axis: 'width', default: 380, min: 280, max: LAYOUT_PX_LIMIT, collapse: true },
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
  readonly sign: DeltaSign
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
  readonly sign: DeltaSign
  readonly value: number
  readonly min: number
  readonly max: number
}

const GROW_KEY: Record<LayoutAxis, { readonly forward: string; readonly back: string }> = {
  width: { forward: 'ArrowRight', back: 'ArrowLeft' },
  height: { forward: 'ArrowDown', back: 'ArrowUp' },
}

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
  readonly sidebar: number | null
  readonly panel: number | null
}

export interface FittedWidths {
  readonly sidebar: number | null
  readonly panel: number | null
}

function budgetOf(app: number, rail: number): number {
  return app - rail - MAIN_MIN
}

export function fitWidths({ app, rail, sidebar, panel }: OuterWidths): FittedWidths {
  const budget = budgetOf(app, rail)
  const excess = (sidebar ?? 0) + (panel ?? 0) - budget
  if (excess <= 0) return { sidebar, panel }
  const fittedPanel = panel === null ? null : Math.min(panel, Math.max(LAYOUT_SPECS.panel.min, panel - excess))
  const rest = (sidebar ?? 0) + (fittedPanel ?? 0) - budget
  const fittedSidebar = sidebar === null || rest <= 0 ? sidebar : Math.min(sidebar, Math.max(LAYOUT_SPECS.sidebar.min, sidebar - rest))
  return { sidebar: fittedSidebar, panel: fittedPanel }
}

export type OuterId = 'sidebar' | 'panel'

const OTHER_OUTER: Record<OuterId, OuterId> = { sidebar: 'panel', panel: 'sidebar' }

export function outerMax(id: OuterId, app: number, rail: number, neighbor: number | null): number {
  const spec = LAYOUT_SPECS[id]
  const neighborMin = neighbor === null ? 0 : LAYOUT_SPECS[OTHER_OUTER[id]].min
  return Math.max(spec.min, Math.min(spec.max, budgetOf(app, rail) - neighborMin))
}

export interface SqueezeInput {
  readonly id: OuterId
  readonly requested: number
  readonly app: number
  readonly rail: number
  readonly neighbor: number | null
}

export interface Squeezed {
  readonly size: number
  readonly neighbor: number | null
}

export function squeezeOuter({ id, requested, app, rail, neighbor }: SqueezeInput): Squeezed {
  const spec = LAYOUT_SPECS[id]
  const size = clampSize(requested, spec.min, outerMax(id, app, rail, neighbor))
  if (neighbor === null) return { size, neighbor }
  const neighborMin = LAYOUT_SPECS[OTHER_OUTER[id]].min
  return { size, neighbor: Math.min(neighbor, Math.max(neighborMin, budgetOf(app, rail) - size)) }
}

export interface OuterPlacement {
  readonly sidebar: number | null
  readonly panel: number | null
  readonly sidebarOverlay: boolean
  readonly panelOverlay: boolean
}

function splitRoomBetweenFloating(room: number, sidebar: number, panel: number): OuterPlacement {
  const { sidebar: sidebarSpec, panel: panelSpec } = LAYOUT_SPECS
  const floatingPanel = Math.max(Math.min(panelSpec.min, room), Math.min(panel, room - sidebarSpec.min))
  const floatingSidebar = Math.max(Math.min(sidebarSpec.min, room), Math.min(sidebar, room - floatingPanel))
  return { sidebar: floatingSidebar, panel: floatingPanel, sidebarOverlay: true, panelOverlay: true }
}

export function placeOuter({ app, rail, sidebar, panel }: OuterWidths): OuterPlacement {
  const room = Math.max(0, app - rail)
  const { sidebar: sidebarSpec, panel: panelSpec } = LAYOUT_SPECS
  const sidebarOverlay = sidebar !== null && room - MAIN_MIN < sidebarSpec.min
  const inGrid = sidebar !== null && !sidebarOverlay ? sidebar : null
  const panelOverlay = panel !== null && room - (inGrid === null ? 0 : sidebarSpec.min) - MAIN_MIN < panelSpec.min
  if (sidebar !== null && panel !== null && sidebarOverlay && panelOverlay) return splitRoomBetweenFloating(room, sidebar, panel)
  const fitted = fitWidths({ app, rail, sidebar: inGrid, panel: panelOverlay ? null : panel })
  const placedSidebar = sidebar !== null && sidebarOverlay ? Math.min(sidebar, room) : fitted.sidebar
  const placedPanel = panel !== null && panelOverlay ? Math.min(panel, Math.max(0, room - (fitted.sidebar ?? 0))) : fitted.panel
  return { sidebar: sidebar === null ? null : placedSidebar, panel: panel === null ? null : placedPanel, sidebarOverlay, panelOverlay }
}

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

export function heightMax(id: HeightPaneId, container: number): number {
  const spec = LAYOUT_SPECS[id]
  return container <= 0 ? spec.max : clampSize(CONTAINER_CEILING[id](container), spec.min, spec.max)
}
