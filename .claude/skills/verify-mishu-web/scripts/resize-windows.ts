import { dragGrow, openHome, readSize } from './resize-panes.ts'
import type { Rig } from './resize-panes.ts'
import { dragBy, expectedMax, geometry, handle, handleCentre, handleInfo, MAIN_MIN, near, PANES, setViewport, SHELL_BRIDGE, until } from './resize-lib.ts'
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

  await setViewport(page, 800, 700)
  await sleep(300)
  g = await geometry(page)
  check(`800 px wide, both panes open: no horizontal scroll, and the panes are at their minima (${String(Math.round(g.sidebar))} and ${String(Math.round(g.panel))}), which leaves the main column ${String(Math.round(g.main))} px because 56 + 200 + 280 + 360 is more than 800`, !g.overflow && near(g.sidebar, sidebar.min) && near(g.panel, panel.min) && g.main > 0, g)
  await shot('window-800-both-light')
  await page.click('button[aria-label="Hide sidebar"]')
  await until(async () => (await geometry(page)).sidebar < 2)
  await sleep(200)
  g = await geometry(page)
  check(`800 px wide with the sidebar closed the main column is ${String(Math.round(g.main))} px, not under ${String(MAIN_MIN)}`, g.main >= MAIN_MIN - 1 && !g.overflow, g)
  await shot('window-800-sidebar-closed-light')
  await page.click('button[aria-label="Show sidebar"]')
  await until(async () => (await geometry(page)).sidebar > 100)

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
      if ((await page.count('[data-testid="terminal-panel"]')) === 0) await page.click('[data-testid="rail-terminal"]')
      await page.waitForSelector('[data-testid="terminal-panel"]')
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
