import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from './cdp.ts'
import { sleep } from './scenario.ts'

export type PaneId = 'sidebar' | 'panel' | 'active' | 'terminal' | 'peek' | 'settingsNav' | 'paperRuns'

export interface PaneDef {
  readonly id: PaneId
  readonly label: string
  readonly axis: 'width' | 'height'
  /** +1 when moving the pointer right or down grows the pane. */
  readonly sign: 1 | -1
  readonly def: number | 'auto'
  readonly min: number
  readonly max: number
  readonly collapse: boolean
  /** The element whose box the handle sizes. */
  readonly box: string
}

// The numbers come from the design table in .work/briefs/resizable-sidebars-design.md, not from apps/web/src/lib/layout.ts, so a wrong spec in the product is a failure.
export const PANES: Readonly<Record<PaneId, PaneDef>> = {
  sidebar: { id: 'sidebar', label: 'Resize sessions sidebar', axis: 'width', sign: 1, def: 280, min: 200, max: 480, collapse: true, box: 'aside[aria-label="Sessions"]' },
  panel: { id: 'panel', label: 'Resize side panel', axis: 'width', sign: -1, def: 380, min: 280, max: 800, collapse: true, box: '[data-testid="side-panel"]' },
  active: { id: 'active', label: 'Resize Active list', axis: 'height', sign: -1, def: 'auto', min: 72, max: 600, collapse: false, box: '[data-testid="active-list"]' },
  terminal: { id: 'terminal', label: 'Resize terminal', axis: 'height', sign: -1, def: 300, min: 120, max: 900, collapse: true, box: '[data-testid="terminal-panel"]' },
  peek: { id: 'peek', label: 'Resize source preview', axis: 'height', sign: -1, def: 'auto', min: 48, max: 600, collapse: false, box: '[data-testid="source-peek"]' },
  settingsNav: { id: 'settingsNav', label: 'Resize settings navigation', axis: 'width', sign: 1, def: 188, min: 140, max: 320, collapse: false, box: 'nav[aria-label="Settings pages"]' },
  paperRuns: { id: 'paperRuns', label: 'Resize runs list', axis: 'width', sign: 1, def: 240, min: 160, max: 480, collapse: false, box: '[data-testid="paper-runs"] > :first-child' },
}

export const MAIN_MIN = 360
export const handle = (id: PaneId) => `[data-resize-id="${id}"]`

export interface Pt {
  readonly x: number
  readonly y: number
}

const json = JSON.stringify

export function centreOf(page: Page, selector: string): Promise<Pt> {
  return page.eval<Pt>(`(() => { const r = document.querySelector(${json(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
}

const mouse = (page: Page, type: string, at: Pt, extra: Record<string, unknown>) => page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...extra })

export const hoverAt = (page: Page, at: Pt) => mouse(page, 'mouseMoved', at, { button: 'none', buttons: 0 })

export async function pressAt(page: Page, at: Pt): Promise<void> {
  await hoverAt(page, at)
  await mouse(page, 'mousePressed', at, { button: 'left', buttons: 1, clickCount: 1 })
}

export const dragTo = (page: Page, at: Pt) => mouse(page, 'mouseMoved', at, { button: 'left', buttons: 1 })

export const releaseAt = (page: Page, at: Pt) => mouse(page, 'mouseReleased', at, { button: 'left', buttons: 0, clickCount: 1 })

export async function doubleClickAt(page: Page, at: Pt): Promise<void> {
  await hoverAt(page, at)
  for (const clickCount of [1, 2]) {
    await mouse(page, 'mousePressed', at, { button: 'left', buttons: 1, clickCount })
    await mouse(page, 'mouseReleased', at, { button: 'left', buttons: 0, clickCount })
  }
}

const STEPS = 6

/** Presses at `from`, moves by (dx, dy) in steps, releases. The end point is held inside the window, so a far drag stops at the window edge. */
export async function dragBy(page: Page, from: Pt, dx: number, dy: number): Promise<Pt> {
  const { w, h } = await page.eval<{ w: number; h: number }>('({ w: innerWidth, h: innerHeight })')
  const end = { x: Math.max(1, Math.min(w - 1, from.x + dx)), y: Math.max(1, Math.min(h - 1, from.y + dy)) }
  await pressAt(page, from)
  for (let step = 1; step <= STEPS; step++) await dragTo(page, { x: from.x + ((end.x - from.x) * step) / STEPS, y: from.y + ((end.y - from.y) * step) / STEPS })
  await releaseAt(page, end)
  return end
}

const KEY_CODES: Readonly<Record<string, number>> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, Enter: 13, Shift: 16 }
const SHIFT = 8

export async function pressKey(page: Page, key: string, shift = false): Promise<void> {
  const code = KEY_CODES[key]
  if (code === undefined) throw new Error(`no key code for ${key}`)
  await page.pressChord(key, key, code, shift ? SHIFT : 0)
}

export interface HandleInfo {
  readonly role: string | null
  readonly label: string | null
  readonly orientation: string | null
  readonly now: number
  readonly min: number
  readonly max: number
  readonly tabindex: string | null
  readonly dataId: string | null
  readonly noDrag: string
  readonly cursor: string
  readonly touch: string
  readonly focused: boolean
  readonly focusVisible: boolean
  readonly resizing: boolean
  readonly line: string
  readonly rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
}

export function handleInfo(page: Page, id: PaneId): Promise<HandleInfo | null> {
  return page.eval<HandleInfo | null>(`(() => {
    const h = document.querySelector(${json(handle(id))})
    if (h === null) return null
    const s = getComputedStyle(h)
    const r = h.getBoundingClientRect()
    return {
      role: h.getAttribute('role'), label: h.getAttribute('aria-label'), orientation: h.getAttribute('aria-orientation'),
      now: Number(h.getAttribute('aria-valuenow')), min: Number(h.getAttribute('aria-valuemin')), max: Number(h.getAttribute('aria-valuemax')),
      tabindex: h.getAttribute('tabindex'), dataId: h.getAttribute('data-resize-id'),
      noDrag: s.getPropertyValue('--wails-draggable').trim(), cursor: s.cursor, touch: s.touchAction,
      focused: document.activeElement === h, focusVisible: h.matches(':focus-visible'), resizing: h.hasAttribute('data-resizing'),
      line: getComputedStyle(h, '::after').backgroundColor,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    }
  })()`)
}

export const focusHandle = (page: Page, id: PaneId) => page.eval(`document.querySelector(${json(handle(id))}).focus()`)

export const handleCentre = (page: Page, id: PaneId) => centreOf(page, handle(id))

/** The pane's current size in CSS px, or -1 when it is not on screen. */
export function sizeOf(page: Page, def: PaneDef): Promise<number> {
  return page.eval<number>(`(() => {
    const e = document.querySelector(${json(def.box)})
    if (e === null) return -1
    const r = e.getBoundingClientRect()
    return r.${def.axis}
  })()`)
}

export async function isOnScreen(page: Page, def: PaneDef): Promise<boolean> {
  return (await sizeOf(page, def)) > 1 && (await handleInfo(page, def.id)) !== null
}

export function hitsHandle(page: Page, id: PaneId): Promise<boolean[]> {
  return page.eval<boolean[]>(`(() => {
    const h = document.querySelector(${json(handle(id))})
    const r = h.getBoundingClientRect()
    const wide = r.width < r.height
    const at = wide ? [[r.left + r.width / 2, r.top + 10], [r.left + r.width / 2, r.top + r.height / 2], [r.left + r.width / 2, Math.min(innerHeight - 2, r.bottom - 10)]] : [[r.left + 10, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 10, r.top + r.height / 2]]
    return at.map(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-resize-id]')?.getAttribute('data-resize-id') === ${json(id)})
  })()`)
}

export interface Geometry {
  readonly innerWidth: number
  readonly rail: number
  readonly main: number
  readonly sidebar: number
  readonly panel: number
  readonly overflow: boolean
}

export function geometry(page: Page): Promise<Geometry> {
  return page.eval<Geometry>(`(() => {
    const width = (s) => document.querySelector(s)?.getBoundingClientRect().width ?? 0
    return {
      innerWidth, rail: width('nav[aria-label="App"]'), main: width('main'), sidebar: width(${json(PANES.sidebar.box)}), panel: width(${json(PANES.panel.box)}),
      overflow: document.documentElement.scrollWidth > innerWidth,
    }
  })()`)
}

const clamp = (n: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, n)))

/** The largest size the pane may reach now, from the container the pane sits in and the other pane that shares the row. */
export async function expectedMax(page: Page, def: PaneDef): Promise<number> {
  if (def.id === 'sidebar' || def.id === 'panel') {
    const g = await geometry(page)
    const other = def.id === 'sidebar' ? g.panel : g.sidebar
    return Math.max(def.min, Math.min(def.max, g.innerWidth - g.rail - MAIN_MIN - other))
  }
  if (def.id === 'settingsNav') {
    const dialog = await page.eval<number>('document.querySelector(\'[data-testid="settings"]\').getBoundingClientRect().width')
    return Math.max(def.min, Math.min(def.max, dialog - 320))
  }
  if (def.id === 'paperRuns') return def.max
  const container = await page.eval<number>(`document.querySelector(${json(def.box)}).parentElement.getBoundingClientRect().height`)
  const ceiling = def.id === 'active' ? container - 180 : def.id === 'terminal' ? container * 0.7 : container * 0.6
  return clamp(ceiling, def.min, def.max)
}

export const near = (a: number, b: number, slack = 1) => Math.abs(a - b) <= slack

export async function until(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) return false
    await sleep(50)
  }
  return true
}

export interface Stored {
  readonly sizes: Readonly<Partial<Record<PaneId, number>>>
}

export function storedSizes(dataDir: string): Stored['sizes'] | null {
  try {
    return (JSON.parse(readFileSync(join(dataDir, 'layout.json'), 'utf8')) as Stored).sizes
  } catch {
    return null
  }
}

export async function cropShot(page: Page, path: string, at: Pt, width = 360, height = 220): Promise<void> {
  const view = await page.eval<{ w: number; h: number }>('({ w: innerWidth, h: innerHeight })')
  const x = Math.max(0, Math.min(view.w - width, at.x - width / 2))
  const y = Math.max(0, Math.min(view.h - height, at.y - height / 2))
  const { data } = (await page.send('Page.captureScreenshot', { format: 'png', clip: { x, y, width, height, scale: 1 } })) as { data: string }
  writeFileSync(path, Buffer.from(data, 'base64'))
}

export async function setViewport(page: Page, width: number, height: number, deviceScaleFactor = 1): Promise<void> {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })
}

export const setTheme = (page: Page, theme: 'light' | 'dark') => page.eval(`document.documentElement.dataset.theme = ${json(theme)}`)

export const SHELL_BRIDGE = `
  window.__posts = []
  window.webkit = { messageHandlers: { external: { postMessage: (message) => window.__posts.push(message) } } }
`
