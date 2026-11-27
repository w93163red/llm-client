import { describe, expect, it } from 'vitest'
import { edgePath, LANE_W, laneCenter, nodeX } from '../src/client/geometry.ts'

describe('where a node and its curve sit in a lane', () => {
  it('centres the main rail in its lane and puts side rails either side of it', () => {
    expect(laneCenter('candidate')).toBe(LANE_W / 2)
    expect(laneCenter('critic')).toBe(LANE_W + LANE_W / 2)
    const xs = [0, 1, 2, 3, 4].map((slot) => nodeX({ lane: 'critic', slot }))
    expect(xs[0]).toBe(laneCenter('critic'))
    expect(new Set(xs).size).toBe(5)
    expect(xs.every((x) => Math.abs(x - laneCenter('critic')) < LANE_W / 2 - 8)).toBe(true)
  })

  it('draws a fork that leaves the main rail just above the branch node, so long rails do not pile up', () => {
    expect(edgePath('fork', { x: 36, y: 10 }, { x: 47, y: 300 })).toMatch(/^M36 264C36 282 47 282 47 300$/)
  })

  it('draws a merge that leaves the branch node and joins the main rail just below it', () => {
    expect(edgePath('merge', { x: 47, y: 100 }, { x: 36, y: 400 })).toMatch(/^M47 100C47 118 36 118 36 136$/)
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
