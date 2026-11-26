import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dragGrow, readSize } from './resize-panes.ts'
import type { Env, Rig } from './resize-panes.ts'
import { cropShot, doubleClickAt, dragTo, focusHandle, handleCentre, handleInfo, hoverAt, isOnScreen, near, pressAt, pressKey, releaseAt, setTheme, setViewport, until } from './resize-lib.ts'
import type { HandleInfo, PaneDef, Pt } from './resize-lib.ts'
import { sleep } from './scenario.ts'

const OFF = 'rgba(0, 0, 0, 0)'
const THEMES = ['light', 'dark'] as const
const FACTORS = [1, 2] as const
const CROP_W = 360
const CROP_H = 220
const TRANSITION_MS = 220
const AWAY = { x: 28, y: 500 }

const pngWidth = (path: string) => readFileSync(path).readUInt32BE(16)

interface Misses {
  readonly rest: unknown[]
  readonly hover: unknown[]
  readonly drag: unknown[]
  readonly focus: unknown[]
}

/** The crop of a tall width handle is centred near its top, where the pane has content, not on the empty middle. */
const cropCentre = (info: HandleInfo | null, c: Pt): Pt => (info === null || info.rect.height < info.rect.width ? c : { x: c.x, y: Math.min(c.y, info.rect.top + 220) })

/** A hover, drag and focus state of one handle, in both themes at 1x and 2x, as crops around the boundary. */
async function handleStates(rig: Rig, def: PaneDef, env: Env): Promise<void> {
  const { page, check } = rig.ctx
  const misses: Misses = { rest: [], hover: [], drag: [], focus: [] }
  const cursor = def.axis === 'width' ? 'col-resize' : 'row-resize'
  await env.open()
  for (const factor of FACTORS) {
    await setViewport(page, 1440, 900, factor)
    for (const theme of THEMES) {
      await setTheme(page, theme)
      await sleep(TRANSITION_MS)
      const tag = `${def.id}-${theme}-${String(factor)}x`
      const shotOf = (state: string, at: Pt) => cropShot(page, join(rig.dir, `${tag}-${state}.png`), at, CROP_W, CROP_H)
      const c = await handleCentre(page, def.id)
      const view = cropCentre(await handleInfo(page, def.id), c)
      await hoverAt(page, AWAY)
      await sleep(TRANSITION_MS)
      await shotOf('rest', view)
      if (factor === 2 && theme === 'light') check(`${def.id}: a 2x crop of ${String(CROP_W)} CSS px is ${String(pngWidth(join(rig.dir, `${tag}-rest.png`)))} px wide`, pngWidth(join(rig.dir, `${tag}-rest.png`)) === CROP_W * 2)
      const resting = await handleInfo(page, def.id)
      if (resting?.line !== OFF) misses.rest.push([tag, resting?.line])

      await hoverAt(page, c)
      await sleep(TRANSITION_MS)
      const hovered = await handleInfo(page, def.id)
      if (hovered?.line === OFF || hovered?.cursor !== cursor) misses.hover.push([tag, hovered?.line, hovered?.cursor])
      await shotOf('hover', view)

      const move = def.axis === 'width' ? { x: 24 * def.sign, y: 0 } : { x: 0, y: 24 * def.sign }
      await pressAt(page, c)
      await dragTo(page, { x: c.x + move.x / 2, y: c.y + move.y / 2 })
      await dragTo(page, { x: c.x + move.x, y: c.y + move.y })
      await sleep(TRANSITION_MS)
      const dragging = await handleInfo(page, def.id)
      if (dragging?.resizing !== true || dragging.line === OFF || dragging.line === hovered?.line) misses.drag.push([tag, dragging?.resizing, dragging?.line, hovered?.line])
      await shotOf('drag', { x: view.x + move.x, y: view.y + move.y })
      await dragTo(page, c)
      await releaseAt(page, c)
      await doubleClickAt(page, await handleCentre(page, def.id))
      await hoverAt(page, AWAY)

      await pressKey(page, 'Shift')
      await focusHandle(page, def.id)
      await sleep(TRANSITION_MS)
      const focused = await handleInfo(page, def.id)
      if (focused?.focused !== true || !focused.focusVisible || focused.line === OFF) misses.focus.push([tag, focused?.focused, focused?.focusVisible, focused?.line])
      await shotOf('focus', cropCentre(focused, await handleCentre(page, def.id)))
      await page.eval('document.activeElement?.blur()')
    }
  }
  const all = 'in light and dark at 1x and 2x'
  check(`${def.id}: at rest the line is not drawn ${all}`, misses.rest.length === 0, misses.rest)
  check(`${def.id}: on hover the line is drawn and the cursor is ${cursor} ${all}`, misses.hover.length === 0, misses.hover)
  check(`${def.id}: while dragging data-resizing is set and the line is drawn in the accent colour ${all}`, misses.drag.length === 0, misses.drag)
  check(`${def.id}: with keyboard focus the line is drawn ${all}`, misses.focus.length === 0, misses.focus)
  await setTheme(page, 'light')
  await setViewport(page, 1440, 900, 1)
}

/** The collapsed and the reopened window, full size, for the three panes that close. */
async function collapsedStates(rig: Rig, def: PaneDef, env: Env): Promise<void> {
  const { page, check } = rig.ctx
  if (env.reopen === undefined) return
  const misses: unknown[] = []
  await env.open()
  const size = await readSize(page, def)
  for (const factor of FACTORS) {
    await setViewport(page, 1440, 900, factor)
    for (const theme of THEMES) {
      await setTheme(page, theme)
      const tag = `${def.id}-${theme}-${String(factor)}x`
      await dragGrow(rig, def, -(size + 100))
      const gone = await until(async () => !(await isOnScreen(page, def)))
      await sleep(TRANSITION_MS)
      await page.screenshot(join(rig.dir, `${tag}-collapsed.png`))
      await env.reopen()
      const back = await until(() => isOnScreen(page, def))
      await sleep(TRANSITION_MS)
      await page.screenshot(join(rig.dir, `${tag}-reopened.png`))
      if (!gone || !back || !near(await readSize(page, def), size)) misses.push([tag, gone, back, await readSize(page, def)])
    }
  }
  check(`${def.id}: dragged to nothing the pane closes, and the button brings it back at ${String(size)} px, in light and dark at 1x and 2x`, misses.length === 0, misses)
  await setTheme(page, 'light')
  await setViewport(page, 1440, 900, 1)
}

export async function visuals(rig: Rig, panes: readonly { readonly def: PaneDef; readonly env: Env }[]): Promise<void> {
  for (const { def, env } of panes) await handleStates(rig, def, env)
  for (const { def, env } of panes) if (def.collapse) await collapsedStates(rig, def, env)
}
