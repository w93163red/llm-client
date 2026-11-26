import { dragGrow, ensureTerminal, openHome, readSize } from './resize-panes.ts'
import type { Rig } from './resize-panes.ts'
import { dragBy, expectedMax, geometry, handle, handleCentre, handleInfo, MAIN_MIN, near, PANES, setTheme, setViewport, SHELL_BRIDGE, until } from './resize-lib.ts'
import type { PaneId } from './resize-lib.ts'
import { sleep } from './scenario.ts'

async function layoutOf(rig: Rig, id: PaneId): Promise<number | undefined> {
  if (rig.mocked) return undefined
  const api = (await (await fetch(`${rig.ctx.base}api/layout`)).json()) as { sizes: Partial<Record<PaneId, number>> }
  return api.sizes[id]
}

/** The two outer panes at three window widths: the main column keeps 360 where the minima allow it, and the window never decides what is saved. */
export async function windowChecks(rig: Rig): Promise<void> {
  const { page, check, shot } = rig.ctx
  const panel = PANES.panel
  const sidebar = PANES.sidebar
  const savedPanel = () => (rig.mocked ? 420 : layoutOf(rig, 'panel'))
  await setViewport(page, 1440, 900)
  await openHome(rig)

  await dragGrow(rig, panel, 40)
  await until(async () => near(await readSize(page, panel), 420))
  await until(async () => (await savedPanel()) === 420)
  await setViewport(page, 1000, 700)
  await sleep(300)
  let g = await geometry(page)
  check(`1000 px wide, both panes open: the main column is ${String(Math.round(g.main))} px, not under ${String(MAIN_MIN)}, and nothing overflows`, g.main >= MAIN_MIN - 1 && !g.overflow, g)
  check(`1000 px wide: the panel shows ${String(Math.round(g.panel))} px while the saved width stays 420${rig.mocked ? '' : ' in layout.json'}`, g.panel < 420 && g.panel >= panel.min && (await savedPanel()) === 420, g)
  const valuemax = (await handleInfo(page, 'panel'))?.max
  check(`1000 px wide: the panel handle's aria-valuemax (${String(valuemax)}) is the room the main column leaves`, valuemax === Math.round(await expectedMax(page, panel)), valuemax)
  await shot('window-1000-light')
  await setViewport(page, 1440, 900)
  await sleep(300)
  g = await geometry(page)
  check(`back at 1440 the panel is ${String(Math.round(g.panel))} px again, the width that was saved before the window shrank`, near(g.panel, 420), g)

  await setViewport(page, 1000, 700)
  await sleep(300)
  await dragGrow(rig, sidebar, 1000)
  await sleep(300)
  g = await geometry(page)
  check(`1000 px wide: dragging the sidebar wider stops where the main column reaches ${String(MAIN_MIN)} (sidebar ${String(Math.round(g.sidebar))}, main ${String(Math.round(g.main))})`, g.main >= MAIN_MIN - 1 && g.sidebar >= sidebar.min, g)
  await dragGrow(rig, sidebar, -(Math.round(await readSize(page, sidebar)) - sidebar.min + 20))
  await dragGrow(rig, panel, 3000)
  await sleep(300)
  g = await geometry(page)
  check(`1000 px wide: with the sidebar at its minimum the panel takes ${String(Math.round(g.panel))} px and the main column keeps ${String(Math.round(g.main))}`, near(g.sidebar, sidebar.min) && g.main >= MAIN_MIN - 1 && near(g.panel, 1000 - g.rail - MAIN_MIN - sidebar.min), g)
  await shot('window-1000-panel-max-light')

  await narrowChecks(rig)
  await setViewport(page, 1440, 900)
  await sleep(300)
  for (const pane of [sidebar, panel]) await dblReset(rig, pane.id)
}

async function dblReset(rig: Rig, id: PaneId): Promise<void> {
  const { page } = rig.ctx
  await page.waitFor(`document.querySelector(${JSON.stringify(handle(id))}) !== null`)
  const at = await handleCentre(page, id)
  for (const clickCount of [1, 2]) {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount })
  }
}

/** A device scale factor of 2: a drag of N CSS px still moves the boundary N CSS px. */
export async function dprChecks(rig: Rig): Promise<void> {
  const { page, check } = rig.ctx
  await setViewport(page, 1440, 900, 2)
  await openHome(rig)
  check('the page runs at a device scale factor of 2', (await page.eval<number>('devicePixelRatio')) === 2)
  for (const def of [PANES.sidebar, PANES.panel, PANES.terminal]) {
    if (def.id === 'terminal') {
      await ensureTerminal(page)
    }
    const before = await readSize(page, def)
    await dragGrow(rig, def, 50)
    await until(async () => near(await readSize(page, def), before + 50))
    const after = await readSize(page, def)
    check(`2x: ${def.id} dragged 50 CSS px grew by ${String(after - before)} CSS px`, near(after, before + 50), [before, after])
    await dblReset(rig, def.id)
    await until(async () => near(await readSize(page, def), before))
  }
  await setViewport(page, 1440, 900, 1)
}

/** The press 6 px under the top edge, where the shell's title row is a drag region, must reach the handle. */
export async function titlebarChecks(rig: Rig): Promise<void> {
  const { page, check } = rig.ctx
  const registered = (await page.send('Page.addScriptToEvaluateOnNewDocument', { source: SHELL_BRIDGE })) as { identifier: string }
  try {
    await setViewport(page, 1440, 900)
    await page.reload()
    await openHome(rig)
    check('shell stand-in: html carries data-shell=macos', (await page.eval('document.documentElement.dataset.shell')) === 'macos')
    for (const def of [PANES.sidebar, PANES.panel]) {
      const info = await handleInfo(page, def.id)
      if (info === null) throw new Error(`no ${def.id} handle`)
      const x = info.rect.left + info.rect.width / 2
      const top = await page.eval<{ id: string | null; drag: string; tag: string }>(`(() => {
        const e = document.elementFromPoint(${String(x)}, 6)
        return { id: e?.closest('[data-resize-id]')?.getAttribute('data-resize-id') ?? null, drag: e === null ? '' : getComputedStyle(e).getPropertyValue('--wails-draggable').trim(), tag: e?.tagName ?? '' }
      })()`)
      check(`${def.id}: the element at 6 px from the top edge, on the boundary, is the handle and is no-drag`, top.id === def.id && top.drag === 'no-drag', top)
      const beside = await page.eval<string>(`getComputedStyle(document.elementFromPoint(${String(x - 40)}, 6)).getPropertyValue('--wails-draggable').trim()`)
      check(`${def.id}: 40 px beside the handle the same row is a drag region (the control)`, beside === 'drag', beside)

      const before = await readSize(page, def)
      await page.eval('window.__posts.length = 0')
      await dragBy(page, { x, y: 6 }, def.sign * 40, 0)
      await sleep(300)
      const posts = await page.eval<string[]>('window.__posts')
      const after = await readSize(page, def)
      check(`${def.id}: a press at 6 px and a 40 px drag resizes it (${String(before)} to ${String(after)}) and never asks the shell to move the window`, near(after, before + 40) && !posts.includes('wails:drag'), { before, after, posts })
      await dblReset(rig, def.id)

      await page.eval('window.__posts.length = 0')
      await dragBy(page, { x: x - 40, y: 6 }, 30, 0)
      await sleep(200)
      const controlPosts = await page.eval<string[]>('window.__posts')
      check(`${def.id}: the same drag started on the title row beside it does ask the shell to move the window`, controlPosts.includes('wails:drag'), controlPosts)
      await page.eval('window.__posts.length = 0')
    }
  } finally {
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: registered.identifier })
  }
  await page.reload()
  await openHome(rig)
}

interface Floating {
  readonly appOverlay: { readonly panel: boolean; readonly sidebar: boolean }
  readonly panel: { readonly position: string; readonly left: number; readonly right: number; readonly width: number; readonly shadow: string; readonly tabHit: boolean; readonly centreHit: boolean } | null
  readonly sidebar: { readonly position: string; readonly left: number; readonly width: number } | null
  readonly main: { readonly left: number; readonly width: number }
  readonly inner: number
  readonly overflow: boolean
}

const FLOATING = `(() => {
  const side = document.querySelector('[data-testid="side-panel"]')
  const root = document.querySelector('main').parentElement
  const rect = (e) => e.getBoundingClientRect()
  const tab = side?.querySelector('[role="tab"], button') ?? null
  const t = tab === null ? { left: 0, top: 0, width: 0, height: 0 } : rect(tab)
  const c = side === null ? { left: 0, top: 0, right: 0, width: 0, height: 0 } : rect(side)
  const hit = (x, y, within) => within.contains(document.elementFromPoint(x, y))
  const aside = document.querySelector('aside[aria-label="Sessions"]')
  const s = aside === null ? null : rect(aside)
  return {
    appOverlay: { panel: root.hasAttribute('data-panel-overlay'), sidebar: root.hasAttribute('data-sidebar-overlay') },
    panel: c.width < 2 ? null : { position: getComputedStyle(side).position, left: c.left, right: c.right, width: c.width, shadow: getComputedStyle(side).boxShadow, tabHit: hit(t.left + t.width / 2, t.top + t.height / 2, tab), centreHit: hit(c.left + c.width / 2, c.top + c.height / 2, side) },
    sidebar: s === null || s.width < 2 ? null : { position: getComputedStyle(aside).position, left: s.left, width: s.width },
    main: { left: rect(document.querySelector('main')).left, width: rect(document.querySelector('main')).width },
    inner: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth,
  }
})()`

/** Windows too narrow for the panes and the 360 px main column: the panel, then the sidebar, float over the main column and the grid keeps the room. */
async function narrowChecks(rig: Rig): Promise<void> {
  const { page, check, shot } = rig.ctx
  const panel = PANES.panel
  const sidebar = PANES.sidebar
  const read = () => page.eval<Floating>(FLOATING)
  await setViewport(page, 1440, 900)
  for (const pane of [sidebar, panel]) await dblReset(rig, pane.id)
  await sleep(300)
  // The panel's default of 380 within what the window leaves: the sidebar's width, or its minimum where it floats too.
  const DEFAULT_PANEL: Readonly<Record<number, number>> = { 800: 380, 716: 380, 600: 344, 500: 280 }
  for (const width of [800, 716, 600, 500]) {
    const wantPanel = DEFAULT_PANEL[width] ?? 380
    const t = `${String(width)} px wide`
    await setViewport(page, width, 700)
    await sleep(400)
    let f = await read()
    const bothFloat = width < 616
    check(`${t}, both panes open: the main column keeps ${String(Math.round(f.main.width))} px (not under ${String(MAIN_MIN)}), nothing scrolls sideways`, f.main.width >= MAIN_MIN - 1 && !f.overflow, f)
    check(`${t}: the panel floats over the right edge at ${String(Math.round(f.panel?.width ?? 0))} px (its saved width within what the window has left), with a shadow`, f.appOverlay.panel && f.panel?.position === 'absolute' && near(f.panel.right, width) && f.panel.shadow !== 'none' && f.panel.width >= panel.min - 1, f)
    // Under 536 px two floating panes cannot both keep their minimum: the sidebar sits above the panel and covers the first tab until it is closed.
    const covered = bothFloat && width < 536
    if (!covered) check(`${t}: the panel's first tab and its middle are the elements under the pointer, so it can be read and used`, f.panel?.tabHit === true && f.panel.centreHit, f.panel)
    check(`${t}: ${bothFloat ? 'the sidebar floats over the left edge from the rail as well' : 'the sidebar keeps its grid column'}`, f.appOverlay.sidebar === bothFloat && (f.sidebar?.position === 'absolute') === bothFloat, f.sidebar)
    if (bothFloat) {
      const reach = await page.eval<{ hide: boolean; close: boolean; gap: number }>(`(() => {
        const hit = (s) => { const b = document.querySelector(s); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }
        return { hide: hit('button[aria-label="Hide sidebar"]'), close: hit('button[aria-label="Close side panel"]'), gap: document.querySelector('[data-testid="side-panel"]').getBoundingClientRect().left - document.querySelector('aside[aria-label="Sessions"]').getBoundingClientRect().right }
      })()`)
      check(`${t}: with both floating, Hide sidebar and Close side panel are each the element under their own centre${reach.gap >= -1 ? ', and the two do not overlap' : `, and the two overlap by the ${String(-Math.round(reach.gap))} px the window lacks`}`, reach.hide && reach.close && (covered ? reach.gap < 0 : reach.gap >= -1), reach)
    }
    await shot(`narrow-${String(width)}-light`)
    await setTheme(page, 'dark')
    await sleep(250)
    await shot(`narrow-${String(width)}-dark`)
    await setTheme(page, 'light')

    const before = Math.round(f.panel?.width ?? 0)
    const handleBox = await handleInfo(page, 'panel')
    check(`${t}: the panel handle sits on the left edge of the floating panel`, handleBox !== null && near(handleBox.rect.left + handleBox.rect.width / 2, width - before, 1), handleBox?.rect)
    await dragGrow(rig, panel, -40)
    await sleep(300)
    f = await read()
    const narrowed = Math.max(panel.min, before - 40)
    check(`${t}: dragging the floating panel's handle 40 px right narrows it to ${String(narrowed)} (${String(Math.round(f.panel?.width ?? 0))})`, near(f.panel?.width ?? 0, narrowed) && f.appOverlay.panel, f.panel)
    await dblReset(rig, 'panel')
    await sleep(300)
    f = await read()
    check(`${t}: a double click puts the panel back to its default, ${String(wantPanel)} px here (${String(Math.round(f.panel?.width ?? 0))})`, f.panel !== null && near(f.panel.width, wantPanel), f.panel)

    await page.click('button[aria-label="Close side panel"]')
    await until(async () => (await read()).panel === null)
    f = await read()
    check(`${t}: the Close side panel button closes the floating panel and the main column is ${String(Math.round(f.main.width))} px`, f.panel === null && f.main.width >= MAIN_MIN - 1, f)
    await page.click('button[aria-label="Show side panel"]')
    await until(async () => (await read()).panel !== null)
    f = await read()
    check(`${t}: Show side panel opens it again at ${String(Math.round(f.panel?.width ?? 0))} px, still floating`, f.panel !== null && f.appOverlay.panel && near(f.panel.width, wantPanel), f.panel)

    if (bothFloat) {
      await page.click('button[aria-label="Hide sidebar"]')
      await until(async () => (await read()).sidebar === null)
      check(`${t}: Hide sidebar closes the floating sidebar`, (await read()).sidebar === null)
      if (covered) {
        const uncovered = await read()
        check(`${t}: with the sidebar closed the panel's first tab is reachable`, uncovered.panel?.tabHit === true, uncovered.panel)
      }
      await page.click('button[aria-label="Show sidebar"]')
      await until(async () => (await read()).sidebar !== null)
      f = await read()
      check(`${t}: Show sidebar opens it over the main column from the rail (${String(Math.round(f.sidebar?.left ?? 0))} px) at ${String(Math.round(f.sidebar?.width ?? 0))} px`, f.sidebar !== null && f.appOverlay.sidebar && near(f.sidebar.left, f.panel === null ? 0 : (await geometry(page)).rail, 1), f.sidebar)
    }
  }
  await setViewport(page, 1440, 900)
  await sleep(400)
  const wide = await read()
  const g = await geometry(page)
  check(`back at 1440 both panes are in the grid again at their saved widths (sidebar ${String(Math.round(g.sidebar))}, panel ${String(Math.round(g.panel))})`, !wide.appOverlay.panel && !wide.appOverlay.sidebar && near(g.sidebar, 280) && near(g.panel, 380) && wide.main.width >= MAIN_MIN, [wide.appOverlay, g])
}
