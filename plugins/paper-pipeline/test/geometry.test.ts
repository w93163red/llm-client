import { describe, expect, it } from 'vitest'
import { edgePath, LANE_W, laneCenter, nodeX, railPath } from '../src/client/geometry.ts'

describe('where a node and its curve sit in a lane', () => {
  it('centres the main rail in its lane and puts side rails either side of it', () => {
    expect(laneCenter('candidate')).toBe(LANE_W / 2)
    expect(laneCenter('critic')).toBe(LANE_W + LANE_W / 2)
    const xs = [0, 1, 2, 3, 4].map((slot) => nodeX({ lane: 'critic', slot }))
    expect(xs[0]).toBe(laneCenter('critic'))
    expect(new Set(xs).size).toBe(5)
    expect(xs.every((x) => Math.abs(x - laneCenter('critic')) < LANE_W / 2 - 8)).toBe(true)
  })

  it('draws a parallel slot as one path: out of the main rail, down its own line, and back', () => {
    const d = railPath({ lane: 'candidate', slot: 1, yFirst: 100, yLast: 400, forkFromNode: true, mergeIntoNode: false })
    expect(d).toBe('M36 100C36 112 48 112 48 124L48 400C48 412 36 412 36 424')
    expect(d.match(/C/g)).toHaveLength(2)
  })

  it('starts a rail above its first node when that node is already on the side, and ends it on the last node of the main rail', () => {
    expect(railPath({ lane: 'critic', slot: 2, yFirst: 100, yLast: 400, forkFromNode: false, mergeIntoNode: true })).toBe('M108 76C108 88 96 88 96 100L96 376C96 388 108 388 108 400')
  })

  it('squeezes the curves of a short rail so they do not cross', () => {
    const d = railPath({ lane: 'candidate', slot: 1, yFirst: 100, yLast: 128, forkFromNode: true, mergeIntoNode: true })
    expect(d).toBe('M36 100C36 107 48 107 48 114L48 114C48 121 36 121 36 128')
  })

  it('draws a join in the same row as a straight line, and a sent-back one as an arc over it', () => {
    expect(edgePath('flow', { x: 36, y: 50 }, { x: 108, y: 50 })).toBe('M36 50L108 50')
    expect(edgePath('retry', { x: 108, y: 50 }, { x: 180, y: 50 })).toBe('M108 50Q144 41 180 50')
  })

  it('draws a join down one rail as a straight line, a near one as an S curve, and a far one as a jog then a straight run', () => {
    expect(edgePath('flow', { x: 36, y: 10 }, { x: 36, y: 90 })).toBe('M36 10L36 90')
    expect(edgePath('flow', { x: 36, y: 10 }, { x: 108, y: 40 })).toBe('M36 10C36 25 108 25 108 40')
    expect(edgePath('retry', { x: 36, y: 10 }, { x: 108, y: 400 })).toBe('M36 10C36 28 108 28 108 46L108 400')
  })
})
