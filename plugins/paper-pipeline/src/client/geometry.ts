import type { LaneEdge, LaneId, LaneNode } from './lanes.ts'
import { LANES } from './lanes.ts'

export const LANE_W = 72
export const SLOT_W = 12
export const OVERVIEW_SCALE = 0.8

const ZIGZAG = [0, 1, -1, 2, -2]

export const lanesWidth = (): number => LANE_W * LANES.length

export const laneCenter = (lane: LaneId): number => LANES.indexOf(lane) * LANE_W + LANE_W / 2

export const nodeX = (node: Pick<LaneNode, 'lane' | 'slot'>): number => laneCenter(node.lane) + (ZIGZAG[node.slot] ?? 0) * SLOT_W

export interface Point {
  readonly x: number
  readonly y: number
}

const ROW_JOG = 18
const SHORT_SPAN = 60

const RAIL_JOG = 12

export function edgePath(kind: LaneEdge['kind'], a: Point, b: Point): string {
  const dy = b.y - a.y
  if (Math.abs(dy) < 1) {
    if (kind === 'retry' && a.x !== b.x) return `M${String(a.x)} ${String(a.y)}Q${String((a.x + b.x) / 2)} ${String(a.y - 9)} ${String(b.x)} ${String(b.y)}`
    return `M${String(a.x)} ${String(a.y)}L${String(b.x)} ${String(b.y)}`
  }
  if (a.x === b.x) return `M${String(a.x)} ${String(a.y)}L${String(b.x)} ${String(b.y)}`
  if (Math.abs(dy) <= SHORT_SPAN) {
    const k = Math.max(10, Math.abs(dy) * 0.5)
    return `M${String(a.x)} ${String(a.y)}C${String(a.x)} ${String(a.y + k)} ${String(b.x)} ${String(b.y - k)} ${String(b.x)} ${String(b.y)}`
  }
  const jog = Math.min(ROW_JOG, Math.abs(dy) / 2)
  return `M${String(a.x)} ${String(a.y)}C${String(a.x)} ${String(a.y + jog)} ${String(b.x)} ${String(a.y + jog)} ${String(b.x)} ${String(a.y + jog * 2)}L${String(b.x)} ${String(b.y)}`
}

export interface RailEnds {
  readonly lane: LaneId
  readonly slot: number
  readonly yFirst: number
  readonly yLast: number
  readonly forkFromNode: boolean
  readonly mergeIntoNode: boolean
}

export function railPath({ lane, slot, yFirst, yLast, forkFromNode, mergeIntoNode }: RailEnds): string {
  const main = laneCenter(lane)
  const x = nodeX({ lane, slot })
  const top = forkFromNode ? yFirst : yFirst - RAIL_JOG * 2
  const bottom = mergeIntoNode ? yLast : yLast + RAIL_JOG * 2
  const j = Math.min(RAIL_JOG, (bottom - top) / 4)
  const n = (v: number): string => String(Math.round(v * 100) / 100)
  return `M${n(main)} ${n(top)}C${n(main)} ${n(top + j)} ${n(x)} ${n(top + j)} ${n(x)} ${n(top + j * 2)}L${n(x)} ${n(bottom - j * 2)}C${n(x)} ${n(bottom - j)} ${n(main)} ${n(bottom - j)} ${n(main)} ${n(bottom)}`
}
