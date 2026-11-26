import { join } from 'node:path'
import type { PaperFacts } from '../../verify-mishu-latex/scripts/paper.ts'
import { mkdirSync } from 'node:fs'
import type { Page } from './cdp.ts'
import { PANES, doubleClickAt, dragBy, expectedMax, focusHandle, geometry, handle, handleCentre, handleInfo, hitsHandle, isOnScreen, MAIN_MIN, near, pressKey, sizeOf, storedSizes, until } from './resize-lib.ts'
import type { PaneDef, PaneId } from './resize-lib.ts'
import { gate, mockUrl, sendInComposer, sleep, startFakeSession } from './scenario.ts'
import type { ScenarioContext } from './scenario.ts'

const GROW = 60
const NUDGE = 40
const KEY_STEP = 8
const KEY_STEP_SHIFT = 32
const COMMIT_WAIT_MS = 400
const OFF = 'rgba(0, 0, 0, 0)'

export interface Rig {
  readonly ctx: ScenarioContext
  readonly mocked: boolean
  readonly name: string
  readonly dir: string
  readonly url: (hash: string) => string
  /** The LaTeX fixture of a real run, which the source preview needs. */
  paper?: PaperFacts
  /** The session page the sidebar, panel, Active list and terminal belong to. */
  home: string
}

/** How to bring one pane on screen, close it, and open it again the way a user does. */
export interface Env {
  readonly open: () => Promise<void>
  /** Leaves the screen that holds the pane so that coming back mounts it again. */
  readonly leave: () => Promise<void>
  readonly reopen?: () => Promise<void>
}

export const stored = (rig: Rig, id: PaneId) => (rig.mocked ? undefined : storedSizes(rig.ctx.run.data)?.[id])

const at = (rig: Rig, id: PaneId) => `${rig.mocked ? 'mock' : 'real'} ${id}`

export async function readSize(page: Page, def: PaneDef): Promise<number> {
  return Math.round(await sizeOf(page, def))
}

/** Waits for the box to reach `want`, then for aria-valuenow to catch up: the value is read from a ResizeObserver, one frame behind the box. */
async function waitSize(page: Page, def: PaneDef, want: number): Promise<number> {
  await until(async () => near(await readSize(page, def), want))
  await until(async () => near(await valueNow(page, def.id), await readSize(page, def)), 1000)
  return readSize(page, def)
}

function waitStored(rig: Rig, id: PaneId, want: number | undefined): Promise<boolean> {
  return until(() => stored(rig, id) === want)
}

/** A check about <data dir>/layout.json. The mock keeps sizes in the page, so a mock run has no such check. */
async function serverCheck(rig: Rig, label: string, id: PaneId, want: number | undefined): Promise<void> {
  if (rig.mocked) return
  rig.ctx.check(label, await waitStored(rig, id, want), stored(rig, id))
}

function growBy(def: PaneDef, px: number): { dx: number; dy: number } {
  const move = def.sign * px
  return def.axis === 'width' ? { dx: move, dy: 0 } : { dx: 0, dy: move }
}

export async function dragGrow(rig: Rig, def: PaneDef, px: number): Promise<void> {
  const from = await handleCentre(rig.ctx.page, def.id)
  const { dx, dy } = growBy(def, px)
  await dragBy(rig.ctx.page, from, dx, dy)
}

async function valueNow(page: Page, id: PaneId): Promise<number> {
  return (await handleInfo(page, id))?.now ?? Number.NaN
}

async function rest(rig: Rig, def: PaneDef): Promise<void> {
  const { page, check } = rig.ctx
  const t = at(rig, def.id)
  const info = await handleInfo(page, def.id)
  if (info === null) throw new Error(`${t}: no handle on screen`)
  check(`${t}: the handle is a separator named "${def.label}"`, info.role === 'separator' && info.label === def.label && info.dataId === def.id, [info.role, info.label])
  check(`${t}: it is ${def.axis === 'width' ? 'vertical' : 'horizontal'}, reachable by Tab and tells the pointer`, info.orientation === (def.axis === 'width' ? 'vertical' : 'horizontal') && info.tabindex === '0' && info.cursor === (def.axis === 'width' ? 'col-resize' : 'row-resize') && info.touch === 'none', info)
  check(`${t}: it opts out of the titlebar drag region`, info.noDrag === 'no-drag', info.noDrag)
  check(`${t}: aria-valuemin is ${String(def.min)} and aria-valuemax is at most ${String(def.max)}`, info.min === def.min && info.max <= def.max && info.max >= def.min, [info.min, info.max])
  const size = await readSize(page, def)
  check(`${t}: aria-valuenow (${String(info.now)}) is the pane's size (${String(size)})`, near(info.now, size), [info.now, size])
  check(`${t}: the pane starts at its default (${String(def.def)})`, def.def === 'auto' ? size > 0 : near(size, def.def), size)
  const hits = await hitsHandle(page, def.id)
  check(`${t}: the handle is the topmost element along its whole length`, hits.every(Boolean), hits)
}

async function dragChecks(rig: Rig, def: PaneDef, start: number): Promise<void> {
  const { page, check } = rig.ctx
  const t = at(rig, def.id)
  const ceiling = await expectedMax(page, def)
  await dragGrow(rig, def, GROW)
  const grown = await waitSize(page, def, Math.min(start + GROW, ceiling))
  check(`${t}: dragging ${String(GROW)} px grows it by ${String(GROW)} px (${String(start)} to ${String(grown)})`, near(grown, Math.min(start + GROW, ceiling)), grown)
  check(`${t}: aria-valuenow follows the drag`, near(await valueNow(page, def.id), grown), await valueNow(page, def.id))
  await dragGrow(rig, def, -GROW / 2)
  const back = await waitSize(page, def, start + GROW / 2)
  check(`${t}: dragging back ${String(GROW / 2)} px leaves it ${String(back - start)} px over its start`, near(back, start + GROW / 2), back)

  if (def.collapse) {
    await dragGrow(rig, def, -(back - def.min + 20))
    const slack = await waitSize(page, def, def.min)
    check(`${t}: 20 px below the minimum clamps at ${String(def.min)} and keeps the pane open`, near(slack, def.min) && (await isOnScreen(page, def)), slack)
  } else {
    await dragGrow(rig, def, -3000)
    const floor = await waitSize(page, def, def.min)
    check(`${t}: dragged far below the minimum it stops at ${String(def.min)}`, near(floor, def.min), floor)
  }
  await dragGrow(rig, def, 3000)
  const max = await expectedMax(page, def)
  const top = await waitSize(page, def, max)
  check(`${t}: dragged far past the maximum it stops at ${String(max)}${def.id === 'sidebar' || def.id === 'panel' ? ' (the room left so that the main column keeps 360)' : ''}`, near(top, max), [top, max])
  if (def.id === 'sidebar' || def.id === 'panel') {
    const g = await geometry(page)
    check(`${t}: at the maximum the main column is ${String(Math.round(g.main))} px, not under ${String(MAIN_MIN)}`, g.main >= MAIN_MIN - 1, g)
  }
}

async function resetChecks(rig: Rig, def: PaneDef, start: number): Promise<void> {
  const { page, check } = rig.ctx
  const t = at(rig, def.id)
  await doubleClickAt(page, await handleCentre(page, def.id))
  const size = await waitSize(page, def, start)
  check(`${t}: a double click resets it to ${def.def === 'auto' ? 'auto (its content height)' : `the default ${String(def.def)}`} (${String(size)})`, near(size, start), size)
  check(`${t}: aria-valuenow is back on ${String(start)}`, near(await valueNow(page, def.id), start), await valueNow(page, def.id))
  if (def.def === 'auto') {
    const style = await page.eval<string>(`document.querySelector(${JSON.stringify(def.box)}).style.height`)
    check(`${t}: the inline height is gone, so the pane sizes itself again`, style === '', style)
  }
  await serverCheck(rig, `${t}: the saved size is gone from layout.json`, def.id, undefined)
}

async function keyChecks(rig: Rig, def: PaneDef, start: number): Promise<void> {
  const { page, check } = rig.ctx
  const t = at(rig, def.id)
  const ceiling = await expectedMax(page, def)
  await focusHandle(page, def.id)
  check(`${t}: the handle takes focus`, (await handleInfo(page, def.id))?.focused === true)
  const forward = def.axis === 'width' ? 'ArrowRight' : 'ArrowDown'
  const backward = def.axis === 'width' ? 'ArrowLeft' : 'ArrowUp'
  const step = async (label: string, key: string, shift: boolean, want: number) => {
    await pressKey(page, key, shift)
    const size = await waitSize(page, def, want)
    const now = await valueNow(page, def.id)
    check(`${t}: ${label} gives ${String(want)} (size ${String(size)}, aria-valuenow ${String(now)})`, near(size, want) && near(now, want), [size, now])
  }
  await step(`${forward}, the boundary moves ${def.axis === 'width' ? 'right' : 'down'} ${String(KEY_STEP)} px`, forward, false, start + def.sign * KEY_STEP)
  await step(`${backward}, back`, backward, false, start)
  await step(`Shift+${forward}, ${String(KEY_STEP_SHIFT)} px`, forward, true, start + def.sign * KEY_STEP_SHIFT)
  await step('Shift+' + backward + ', back', backward, true, start)
  await step('Home, the minimum', 'Home', false, def.min)
  await step('End, the maximum', 'End', false, ceiling)
  await sleep(COMMIT_WAIT_MS)
  await serverCheck(rig, `${t}: a key change is saved in layout.json after the pause (${String(ceiling)})`, def.id, ceiling)
  await step('Enter, the default', 'Enter', false, start)
  await serverCheck(rig, `${t}: Enter removed the saved size from layout.json`, def.id, undefined)
}

async function persistChecks(rig: Rig, def: PaneDef, env: Env, start: number): Promise<number> {
  const { page, check } = rig.ctx
  const t = at(rig, def.id)
  await dragGrow(rig, def, NUDGE)
  const want = start + NUDGE
  const size = await waitSize(page, def, want)
  check(`${t}: dragged ${String(NUDGE)} px for the persistence check (${String(size)})`, near(size, want), size)
  await serverCheck(rig, `${t}: the size reaches <data dir>/layout.json (${String(size)})`, def.id, size)
  if (!rig.mocked) {
    const api = (await (await fetch(`${rig.ctx.base}api/layout`)).json()) as { sizes: Partial<Record<PaneId, number>> }
    check(`${t}: GET /api/layout answers with the same size`, api.sizes[def.id] === size, api.sizes)
    await page.reload()
  } else {
    await env.leave()
  }
  await env.open()
  await page.waitFor(`document.querySelector(${JSON.stringify(handle(def.id))}) !== null`, 15000)
  const after = await waitSize(page, def, size)
  check(`${t}: after ${rig.mocked ? 'leaving and coming back' : 'a reload'} it is ${String(after)} px, as it was left`, near(after, size), [after, size])
  check(`${t}: aria-valuenow reads ${String(after)} too`, near(await valueNow(page, def.id), after), await valueNow(page, def.id))
  return size
}

async function collapseChecks(rig: Rig, def: PaneDef, env: Env, saved: number): Promise<void> {
  const { page, check } = rig.ctx
  const t = at(rig, def.id)
  if (env.reopen === undefined) throw new Error(`${t}: no way to reopen`)
  await dragGrow(rig, def, -(saved - def.min + 100))
  const gone = await until(async () => !(await isOnScreen(page, def)))
  check(`${t}: dragged 100 px below the minimum the pane closes and its handle goes`, gone, await sizeOf(page, def))
  await serverCheck(rig, `${t}: layout.json still holds ${String(saved)} after the closing drag`, def.id, saved)
  await rig.ctx.shot(`${def.id}-collapsed-light`)
  await env.reopen()
  await page.waitFor(`document.querySelector(${JSON.stringify(handle(def.id))}) !== null`, 10000)
  const size = await waitSize(page, def, saved)
  check(`${t}: the existing button brings it back at its saved ${String(saved)} px (${String(size)})`, near(size, saved), size)
  await rig.ctx.shot(`${def.id}-reopened-light`)
}

export async function exercise(rig: Rig, def: PaneDef, env: Env): Promise<void> {
  await env.open()
  await rest(rig, def)
  const start = await readSize(rig.ctx.page, def)
  await dragChecks(rig, def, start)
  await resetChecks(rig, def, start)
  await keyChecks(rig, def, start)
  const saved = await persistChecks(rig, def, env, start)
  if (def.collapse) await collapseChecks(rig, def, env, saved)
  await doubleClickAt(rig.ctx.page, await handleCentre(rig.ctx.page, def.id))
  await waitSize(rig.ctx.page, def, start)
}

export function makeRig(ctx: ScenarioContext, mocked: boolean, name: string): Rig {
  const url = (hash: string) => (mocked ? mockUrl(ctx.base, '&theme=light', hash) : `${ctx.base}?theme=light${hash}`)
  const dir = join(ctx.run.scratch, name)
  mkdirSync(dir, { recursive: true })
  return { ctx, mocked, name, dir, url, home: url(mocked ? '#/sessions/s-fix-flaky' : '#/new') }
}

export async function prepareSession(rig: Rig): Promise<void> {
  const { page, base, run } = rig.ctx
  if (rig.mocked) return
  // A run directory may hold sizes from an earlier drive. Every pane starts from its default.
  for (const id of Object.keys(PANES)) await fetch(`${base}api/layout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, size: null }) })
  const session = await startFakeSession({ page, base, run, message: 'resize' })
  rig.home = rig.url(`#/sessions/${session.id}`)
  const api = (path: string, body: unknown) => fetch(`${base}api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  for (const name of ['alpha', 'beta', 'gamma', 'delta']) {
    const made = (await (await api('/sessions', { agent: 'fake', cwd: run.workspace })).json()) as { id: string }
    await api(`/sessions/${made.id}/prompt`, { text: `${name} done` })
  }
  await gate(rig.ctx, 'finished sessions that were not opened fill the Active list', 'document.querySelectorAll("[data-testid=active-row]").length >= 4', 20000)
  await sendInComposer(page, 'ready')
}

export async function openHome(rig: Rig): Promise<void> {
  const { page } = rig.ctx
  const here = await page.eval<boolean>(`location.hash === ${JSON.stringify(new URL(rig.home).hash)} && document.querySelector('[data-testid="active-list"]') !== null`)
  if (!here) await page.goto(rig.home)
  // The composer is there once the session has loaded, which is when the rail knows whether this session's terminal is open.
  await page.waitFor('document.querySelector("[data-testid=active-list]") !== null && document.querySelector("[data-resize-id=sidebar]") !== null && document.querySelector("[data-testid=composer], [data-testid=approval-card]") !== null', 15000)
}

export async function leaveHome(rig: Rig): Promise<void> {
  await rig.ctx.page.eval(`location.hash = ${JSON.stringify(rig.mocked ? '#/sessions/s-tracing' : '#/new')}`)
  await sleep(300)
}

/** The rail button is the truth about whether the dock is meant to be open: the panel itself arrives a moment after a reload. */
export async function ensureTerminal(page: Page): Promise<void> {
  const open = await page.eval<boolean>('document.querySelector("[data-testid=rail-terminal]")?.getAttribute("aria-current") === "page"')
  if (!open) await page.click('[data-testid="rail-terminal"]')
  await page.waitForSelector('[data-testid="terminal-panel"]', 15000)
}

export function envs(rig: Rig): Readonly<Record<'sidebar' | 'panel' | 'active' | 'terminal' | 'settingsNav' | 'paperRuns', Env>> {
  const { page } = rig.ctx
  const home = { open: () => openHome(rig), leave: () => leaveHome(rig) }
  return {
    sidebar: { ...home, reopen: () => page.click('button[aria-label="Show sidebar"]') },
    panel: { ...home, reopen: () => page.click('button[aria-label="Show side panel"]') },
    active: home,
    terminal: {
      open: async () => {
        await openHome(rig)
        await ensureTerminal(page)
      },
      leave: () => leaveHome(rig),
      reopen: () => page.click('[data-testid="rail-terminal"]'),
    },
    settingsNav: {
      open: async () => {
        if ((await page.count('[data-testid="settings"]')) === 0) await page.goto(rig.url('#/settings/general'))
        await page.waitForSelector('[data-testid="settings"]')
      },
      leave: async () => { await page.goto(rig.home); await page.waitForSelector('[data-testid="active-list"]') },
    },
    paperRuns: {
      open: async () => {
        if ((await page.count('[data-testid="paper-runs"]')) === 0) await page.goto(rig.url('#/page/paper-pipeline/runs'))
        await page.waitForSelector('[data-testid="paper-runs"] [data-resize-id="paperRuns"]', 15000)
      },
      leave: async () => { await page.goto(rig.home); await page.waitForSelector('[data-testid="active-list"]') },
    },
  }
}
