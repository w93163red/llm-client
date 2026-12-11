import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { LAYOUT_IDS } from '@mishu/protocol'
import {
  clampSize,
  dragSize,
  fitWidths,
  heightMax,
  keySize,
  LAYOUT_SPECS,
  MAIN_MIN,
  outerMax,
  squeezeOuter,
  overlayMax,
  placeOuter,
  resolveSize,
} from '../src/lib/layout.ts'

const px = fc.integer({ min: -2000, max: 4000 })
const bounds = fc.tuple(fc.integer({ min: 1, max: 600 }), fc.integer({ min: 0, max: 1200 })).map(([min, extra]) => ({ min, max: min + extra }))

describe('the spec table', () => {
  it('has a sane spec for every pane id', () => {
    for (const id of LAYOUT_IDS) {
      const spec = LAYOUT_SPECS[id]
      expect(spec.min).toBeGreaterThan(0)
      expect(spec.max).toBeGreaterThan(spec.min)
      if (spec.default !== 'auto') expect(spec.default).toBeGreaterThanOrEqual(spec.min)
      if (spec.default !== 'auto') expect(spec.default).toBeLessThanOrEqual(spec.max)
    }
  })

  it('gives each pane the default and the limits the user sees', () => {
    const pin = (id: (typeof LAYOUT_IDS)[number]) => {
      const { default: initial, min, max } = LAYOUT_SPECS[id]
      return [initial, min, max]
    }
    expect(Object.fromEntries(LAYOUT_IDS.map((id) => [id, pin(id)]))).toEqual({
      sidebar: [280, 200, 480],
      panel: [380, 280, 10_000],
      active: ['auto', 72, 600],
      terminal: [300, 120, 900],
      peek: ['auto', 48, 600],
      settingsNav: [188, 140, 320],
      paperRuns: [240, 160, 480],
    })
  })

  it('lets only the outer panes and the terminal collapse', () => {
    expect(LAYOUT_IDS.filter((id) => LAYOUT_SPECS[id].collapse)).toEqual(['sidebar', 'panel', 'terminal'])
  })
})

describe('clampSize and resolveSize', () => {
  it('keeps every size inside the bounds and on whole pixels', () => {
    fc.assert(fc.property(fc.double({ min: -5000, max: 5000, noNaN: true }), bounds, (size, { min, max }) => {
      const out = clampSize(size, min, max)
      expect(out).toBeGreaterThanOrEqual(min)
      expect(out).toBeLessThanOrEqual(max)
      expect(Number.isInteger(out)).toBe(true)
    }))
  })

  it('rounds a fraction to the nearest pixel inside the bounds', () => {
    expect(clampSize(299.4, 200, 480)).toBe(299)
    expect(clampSize(299.6, 200, 480)).toBe(300)
    expect(clampSize(199.6, 200, 480)).toBe(200)
    expect(clampSize(480.4, 200, 480)).toBe(480)
  })

  it('returns the default for a pane with nothing saved', () => {
    for (const id of LAYOUT_IDS) expect(resolveSize(undefined, LAYOUT_SPECS[id])).toBe(LAYOUT_SPECS[id].default)
  })

  it('clamps a saved size from an older build into the spec', () => {
    expect(resolveSize(5000, LAYOUT_SPECS.sidebar)).toBe(480)
    expect(resolveSize(10, LAYOUT_SPECS.sidebar)).toBe(200)
    expect(resolveSize(300, LAYOUT_SPECS.sidebar)).toBe(300)
  })

  it('always resolves a saved size into the spec range', () => {
    fc.assert(fc.property(fc.constantFrom(...LAYOUT_IDS), fc.integer({ min: 1, max: 10_000 }), (id, saved) => {
      const spec = LAYOUT_SPECS[id]
      const size = resolveSize(saved, spec)
      expect(size).toBeGreaterThanOrEqual(spec.min)
      expect(size).toBeLessThanOrEqual(spec.max)
    }))
  })
})

describe('dragSize', () => {
  it('always yields a size inside the bounds when it does not collapse', () => {
    fc.assert(fc.property(px, px, fc.constantFrom<1 | -1>(1, -1), bounds, fc.boolean(), (start, delta, sign, { min, max }, collapse) => {
      const result = dragSize({ start, delta, sign, min, max, collapse })
      if (result.kind === 'size') {
        expect(result.size).toBeGreaterThanOrEqual(min)
        expect(result.size).toBeLessThanOrEqual(max)
      }
    }))
  })

  it('collapses exactly when the raw size is below the minimum by more than the slack', () => {
    fc.assert(fc.property(px, px, fc.constantFrom<1 | -1>(1, -1), bounds, (start, delta, sign, { min, max }) => {
      const raw = start + sign * delta
      const result = dragSize({ start, delta, sign, min, max, collapse: true })
      expect(result.kind === 'collapse').toBe(raw < min - 48)
    }))
  })

  it('never collapses a pane that cannot collapse', () => {
    fc.assert(fc.property(px, px, bounds, (start, delta, { min, max }) => {
      expect(dragSize({ start, delta, sign: 1, min, max, collapse: false }).kind).toBe('size')
    }))
  })

  it('stops at the minimum at the slack edge and collapses one pixel past it', () => {
    const base = { start: 300, sign: 1 as const, min: 200, max: 480, collapse: true }
    expect(dragSize({ ...base, delta: -148 })).toEqual({ kind: 'size', size: 200 })
    expect(dragSize({ ...base, delta: -149 })).toEqual({ kind: 'collapse' })
  })

  it('grows a pane on the right edge when the pointer moves left', () => {
    expect(dragSize({ start: 380, delta: -40, sign: -1, min: 280, max: 800, collapse: true })).toEqual({ kind: 'size', size: 420 })
  })
})

describe('keySize', () => {
  const base = { shift: false, axis: 'width' as const, sign: 1 as const, value: 300, min: 200, max: 480 }

  it('moves 8 pixels, or 32 with Shift', () => {
    expect(keySize({ ...base, key: 'ArrowRight' })).toBe(308)
    expect(keySize({ ...base, key: 'ArrowLeft' })).toBe(292)
    expect(keySize({ ...base, key: 'ArrowRight', shift: true })).toBe(332)
  })

  it('moves the boundary, so a pane on the far edge shrinks on ArrowRight', () => {
    expect(keySize({ ...base, sign: -1, key: 'ArrowRight' })).toBe(292)
  })

  it('answers ArrowUp and ArrowDown only for a height pane', () => {
    expect(keySize({ ...base, key: 'ArrowDown' })).toBeNull()
    expect(keySize({ ...base, axis: 'height', key: 'ArrowDown' })).toBe(308)
    expect(keySize({ ...base, axis: 'height', key: 'ArrowRight' })).toBeNull()
  })

  it('jumps to the limits and clamps at them', () => {
    expect(keySize({ ...base, key: 'Home' })).toBe(200)
    expect(keySize({ ...base, key: 'End' })).toBe(480)
    expect(keySize({ ...base, value: 478, key: 'ArrowRight', shift: true })).toBe(480)
    expect(keySize({ ...base, value: 204, key: 'ArrowLeft' })).toBe(200)
    expect(keySize({ ...base, value: 210, key: 'ArrowLeft', shift: true })).toBe(200)
  })

  it('ignores other keys', () => {
    expect(keySize({ ...base, key: 'a' })).toBeNull()
  })
})

describe('fitWidths', () => {
  const rail = 52
  const open = fc.integer({ min: 0, max: 800 }).map((n) => n)

  it('keeps the main column at MAIN_MIN unless both panes are already at their minimum', () => {
    fc.assert(fc.property(fc.integer({ min: 400, max: 2400 }), fc.option(fc.integer({ min: 200, max: 480 }), { nil: null }), fc.option(fc.integer({ min: 280, max: 800 }), { nil: null }), (app, sidebar, panel) => {
      const fitted = fitWidths({ app, rail, sidebar, panel })
      const total = (fitted.sidebar ?? 0) + (fitted.panel ?? 0)
      const atMin = (fitted.sidebar === null || fitted.sidebar === 200) && (fitted.panel === null || fitted.panel === 280)
      expect(total + MAIN_MIN + rail <= app || atMin).toBe(true)
    }))
  })

  it('never grows a pane, never goes below a minimum and keeps a closed pane closed', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 2400 }), fc.option(fc.integer({ min: 200, max: 480 }), { nil: null }), fc.option(fc.integer({ min: 280, max: 800 }), { nil: null }), (app, sidebar, panel) => {
      const fitted = fitWidths({ app, rail, sidebar, panel })
      expect(fitted.sidebar === null).toBe(sidebar === null)
      expect(fitted.panel === null).toBe(panel === null)
      if (fitted.sidebar !== null && sidebar !== null) {
        expect(fitted.sidebar).toBeLessThanOrEqual(sidebar)
        expect(fitted.sidebar).toBeGreaterThanOrEqual(200)
      }
      if (fitted.panel !== null && panel !== null) {
        expect(fitted.panel).toBeLessThanOrEqual(panel)
        expect(fitted.panel).toBeGreaterThanOrEqual(280)
      }
    }))
  })

  it('shrinks the panel before the sidebar', () => {
    expect(fitWidths({ app: 1000, rail, sidebar: 300, panel: 500 })).toEqual({ sidebar: 300, panel: 288 })
  })

  it('shrinks the sidebar once the panel is at its minimum', () => {
    expect(fitWidths({ app: 900, rail, sidebar: 300, panel: 380 })).toEqual({ sidebar: 208, panel: 280 })
  })

  it('leaves widths that already fit alone', () => {
    expect(fitWidths({ app: 1600, rail, sidebar: 280, panel: 380 })).toEqual({ sidebar: 280, panel: 380 })
  })

  it('is stable: fitting twice changes nothing more', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 2400 }), open, open, (app, s, p) => {
      const sidebar = Math.max(200, s)
      const panel = Math.max(280, p)
      const once = fitWidths({ app, rail, sidebar, panel })
      expect(fitWidths({ app, rail, ...once })).toEqual(once)
    }))
  })
})

describe('outerMax', () => {
  it('leaves the main column its minimum next to the other pane', () => {
    expect(outerMax('sidebar', 1400, 52, 380)).toBe(480)
    expect(outerMax('sidebar', 900, 52, 380)).toBe(208)
    expect(outerMax('panel', 1200, 52, 280)).toBe(588)
    expect(outerMax('panel', 2400, 52, 280)).toBe(1788)
    expect(outerMax('panel', 1920, 52, null)).toBe(1508)
  })

  it('never drops below the pane minimum and treats a closed neighbor as zero', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 3000 }), fc.option(fc.integer({ min: 200, max: 800 }), { nil: null }), (app, other) => {
      const max = outerMax('panel', app, 52, other)
      expect(max).toBeGreaterThanOrEqual(280)
      expect(max).toBeLessThanOrEqual(LAYOUT_SPECS.panel.max)
    }))
    expect(outerMax('sidebar', 1000, 52, null)).toBe(480)
  })
})

describe('squeezeOuter', () => {
  const rail = 56

  it('takes the room from the neighbor down to its minimum once the main column is at its minimum', () => {
    expect(squeezeOuter({ id: 'panel', requested: 5000, app: 1440, rail, neighbor: 280 })).toEqual({ size: 824, neighbor: 200 })
    expect(squeezeOuter({ id: 'panel', requested: 600, app: 1440, rail, neighbor: 280 })).toEqual({ size: 600, neighbor: 280 })
  })

  it('squeezes only as much as needed', () => {
    expect(squeezeOuter({ id: 'panel', requested: 750, app: 1440, rail, neighbor: 280 })).toEqual({ size: 750, neighbor: 274 })
  })

  it('mirrors for the sidebar, squeezing the panel to its minimum', () => {
    expect(squeezeOuter({ id: 'sidebar', requested: 5000, app: 1440, rail, neighbor: 700 })).toEqual({ size: 480, neighbor: 544 })
    expect(squeezeOuter({ id: 'sidebar', requested: 480, app: 900, rail, neighbor: 400 })).toEqual({ size: 204, neighbor: 280 })
  })

  it('leaves a missing neighbor alone and only bounds the size', () => {
    expect(squeezeOuter({ id: 'panel', requested: 5000, app: 1440, rail, neighbor: null })).toEqual({ size: 1024, neighbor: null })
  })

  it('never breaks the minimums or the main column room', () => {
    fc.assert(fc.property(fc.constantFrom<'sidebar' | 'panel'>('sidebar', 'panel'), fc.integer({ min: 0, max: 4000 }), fc.integer({ min: 1000, max: 3000 }), fc.integer({ min: 200, max: 1500 }), (id, requested, app, neighbor) => {
      const other = id === 'sidebar' ? 'panel' : 'sidebar'
      const out = squeezeOuter({ id, requested, app, rail, neighbor: Math.max(neighbor, LAYOUT_SPECS[other].min) })
      expect(out.size).toBeGreaterThanOrEqual(LAYOUT_SPECS[id].min)
      expect(out.neighbor).toBeGreaterThanOrEqual(LAYOUT_SPECS[other].min)
      expect(out.size + (out.neighbor ?? 0)).toBeLessThanOrEqual(app - rail - MAIN_MIN)
    }))
  })
})

describe('placeOuter', () => {
  const rail = 56

  it('keeps both panes in the grid while the main column keeps its minimum', () => {
    expect(placeOuter({ app: 1440, rail, sidebar: 280, panel: 380 })).toEqual({ sidebar: 280, panel: 380, sidebarOverlay: false, panelOverlay: false })
    expect(placeOuter({ app: 1000, rail, sidebar: 280, panel: 380 })).toEqual({ sidebar: 280, panel: 304, sidebarOverlay: false, panelOverlay: false })
  })

  it('floats the panel first, once the sidebar at its minimum and the main column leave it less than its minimum', () => {
    const placed = placeOuter({ app: 716, rail, sidebar: 280, panel: 380 })
    expect(placed).toEqual({ sidebar: 280, panel: 380, sidebarOverlay: false, panelOverlay: true })
    expect(placeOuter({ app: 896, rail, sidebar: 280, panel: 380 }).panelOverlay).toBe(false)
    expect(placeOuter({ app: 895, rail, sidebar: 280, panel: 380 }).panelOverlay).toBe(true)
  })

  it('floats the sidebar too when its minimum does not fit beside the main column', () => {
    expect(placeOuter({ app: 600, rail, sidebar: 280, panel: 380 })).toEqual({ sidebar: 200, panel: 344, sidebarOverlay: true, panelOverlay: true })
    expect(placeOuter({ app: 500, rail, sidebar: 280, panel: null })).toMatchObject({ sidebarOverlay: true, panel: null })
    expect(placeOuter({ app: 616, rail, sidebar: 280, panel: null }).sidebarOverlay).toBe(false)
    expect(placeOuter({ app: 615, rail, sidebar: 280, panel: null }).sidebarOverlay).toBe(true)
  })

  it('limits a floating pane to the room the window has left', () => {
    expect(placeOuter({ app: 400, rail, sidebar: 480, panel: 800 })).toEqual({ sidebar: 200, panel: 280, sidebarOverlay: true, panelOverlay: true })
    expect(placeOuter({ app: 400, rail, sidebar: 480, panel: null })).toEqual({ sidebar: 344, panel: null, sidebarOverlay: true, panelOverlay: false })
  })

  it('never lets the main column fall under its minimum while a pane is in the grid, and keeps closed panes closed', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 2400 }), fc.option(fc.integer({ min: 200, max: 480 }), { nil: null }), fc.option(fc.integer({ min: 280, max: 800 }), { nil: null }), (app, sidebar, panel) => {
      const placed = placeOuter({ app, rail, sidebar, panel })
      expect(placed.sidebar === null).toBe(sidebar === null)
      expect(placed.panel === null).toBe(panel === null)
      const grid = (placed.sidebarOverlay ? 0 : (placed.sidebar ?? 0)) + (placed.panelOverlay ? 0 : (placed.panel ?? 0))
      if (app - rail >= MAIN_MIN) expect(app - rail - grid).toBeGreaterThanOrEqual(MAIN_MIN)
      if (placed.sidebar !== null && placed.panel !== null && !placed.panelOverlay && !placed.sidebarOverlay) expect(app - rail - grid).toBeGreaterThanOrEqual(MAIN_MIN)
    }))
  })
})

describe('overlayMax', () => {
  it('is what the window has left beside the pane that keeps a grid column', () => {
    expect(overlayMax('panel', 716, 56, 280)).toBe(380)
    expect(overlayMax('panel', 600, 56, null)).toBe(544)
    expect(overlayMax('sidebar', 600, 56, null)).toBe(480)
    expect(overlayMax('panel', 300, 56, null)).toBe(280)
    expect(overlayMax('panel', 600, 56, 200)).toBe(344)
  })
})

describe('heightMax', () => {
  it('bounds each stacked pane by its container', () => {
    expect(heightMax('active', 800)).toBe(600)
    expect(heightMax('active', 500)).toBe(320)
    expect(heightMax('terminal', 1000)).toBe(700)
    expect(heightMax('peek', 500)).toBe(300)
  })

  it('keeps the pane minimum in a container too small for it and the static ceiling in a taller one', () => {
    expect(heightMax('active', 200)).toBe(72)
    expect(heightMax('terminal', 100)).toBe(120)
    expect(heightMax('terminal', 5000)).toBe(900)
  })

  it('leaves the static ceiling while the container is unmeasured', () => {
    expect(heightMax('active', 0)).toBe(LAYOUT_SPECS.active.max)
    expect(heightMax('peek', 0)).toBe(LAYOUT_SPECS.peek.max)
  })
})
