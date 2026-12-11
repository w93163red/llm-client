import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { awaitIdle, gate, openPreview, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { centreOf, dragBy, handle, hitsHandle, MAIN_MIN } from '../resize-lib.ts'
import { DOC, FILE, PANEL, writeFixture } from '../markdown-preview.ts'

const SIDE = '[data-testid="side-panel"]'
const SPEC_MAX_BEFORE = 800
const widthOf = (selector: string) => `document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().width`
const viewport = (width: number, height = 900) => ({ width, height, deviceScaleFactor: 1, mobile: false })
const SIDEBAR = 'aside[aria-label="Sessions"]'
const SIDEBAR_MIN = 200

function wideTable(): string {
  const head = Array.from({ length: 8 }, (_, i) => `列${String(i + 1)}`)
  const row = (n: number) => head.map((_, i) => `第${String(n)}行第${String(i + 1)}列的比较长的中文内容说明文字`)
  return ['# 面试准备', '', `| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...Array.from({ length: 12 }, (_, n) => `| ${row(n).join(' | ')} |`)].join('\n')
}

export const run: Scenario = async (context) => {
  const { page, base, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-panel-resize-markdown needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const step = { page, check }
  const fixture = writeFixture(info.scratch)
  writeFileSync(join(fixture.folder, 'interview-prep.md'), wideTable())
  const setWindow = async (width: number, height = 900) => {
    await page.send('Emulation.setDeviceMetricsOverride', viewport(width, height))
    await sleep(500)
  }
  const panelWidth = () => page.eval<number>(widthOf(SIDE))
  const mainWidth = () => page.eval<number>(widthOf('main'))
  const dragHandle = async (dx: number, where: 'top' | 'middle' | 'bottom' = 'middle') => {
    const at = await centreOf(page, handle('panel'))
    const box = await page.eval<{ top: number; bottom: number }>(`(() => { const r = document.querySelector(${JSON.stringify(handle('panel'))}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom } })()`)
    const y = where === 'top' ? box.top + 8 : where === 'bottom' ? box.bottom - 8 : at.y
    await dragBy(page, { x: at.x, y }, dx, 0)
    await sleep(300)
  }

  await setWindow(1440)
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'hello panel', folder: fixture.folder, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]") !== null', 15000)
  await awaitIdle(page, 15000)
  const session = await sessionIdOf(page)
  await page.eval(`fetch('/api/layout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'panel', size: null }) })`)
  await page.goto(`${base}#/sessions/${session}`)
  await sleep(1500)
  if (await page.eval<boolean>('document.querySelector("[data-testid=panel-tab-preview]") === null')) await page.click('button[aria-label="Show side panel"]')
  await openPreview(page, 'markdown')
  await gate(step, 'Markdown panel is open', `document.querySelector(${JSON.stringify(PANEL)}) !== null`, 15000)
  await gate(step, 'the file select lists the wide file', `[...(document.querySelector(${JSON.stringify(FILE)})?.options ?? [])].some((o) => o.value === 'interview-prep.md')`, 15000)
  await page.eval(`(() => { const s = document.querySelector(${JSON.stringify(FILE)}); s.value = 'interview-prep.md'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await gate(step, 'the wide Chinese table is shown', `document.querySelector(${JSON.stringify(`${DOC} table`)}) !== null`, 8000)
  await sleep(500)

  check('the handle is the topmost element along its whole length with the table open', (await hitsHandle(page, 'panel')).every(Boolean), await hitsHandle(page, 'panel'))
  for (const where of ['top', 'middle', 'bottom'] as const) {
    for (const [name, dx] of [['grow', -60], ['shrink', 40]] as const) {
      const start = await panelWidth()
      await dragHandle(dx, where)
      const now = await panelWidth()
      check(`${name} at the ${where} of the edge moves the panel by the drag`, now === start - dx, { start, now, dx })
    }
  }

  const touchAt = await centreOf(page, handle('panel'))
  const touchStart = await panelWidth()
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchAt.x, y: touchAt.y }] })
  for (let i = 1; i <= 6; i++) await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchAt.x - i * 10, y: touchAt.y }] })
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(300)
  check('a touch drag moves the panel', (await panelWidth()) === touchStart + 60, { touchStart, now: await panelWidth() })

  await dragHandle(-2000)
  const at1440 = { panel: await panelWidth(), main: await mainWidth(), max: await page.eval<string>('document.querySelector("[data-resize-id=panel]").getAttribute("aria-valuemax")') }
  check('at 1440 a drag to the far left leaves the main column its 360 px minimum', at1440.main === MAIN_MIN && String(at1440.panel) === at1440.max, at1440)

  await setWindow(1920)
  await dragHandle(-2000)
  const wide = { panel: await panelWidth(), main: await mainWidth(), max: await page.eval<string>('document.querySelector("[data-resize-id=panel]").getAttribute("aria-valuemax")') }
  await shot('panel-dragged-far-left-1920')
  check(`at 1920 the panel grows past ${String(SPEC_MAX_BEFORE)} px, down to the main column minimum`, wide.panel > SPEC_MAX_BEFORE && wide.main === MAIN_MIN && String(wide.panel) === wide.max, wide)

  const sidebarWidth = () => page.eval<number>(widthOf(SIDEBAR))
  const savedSizes = () => page.eval<{ sidebar?: number; panel?: number }>(`fetch('/api/layout').then((r) => r.json()).then((body) => body.sizes ?? body)`)
  const resetSizes = async () => {
    for (const id of ['sidebar', 'panel']) await page.eval(`fetch('/api/layout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: ${JSON.stringify(id)}, size: null }) })`)
    await page.goto(`${base}#/sessions/${session}`)
    await page.eval('location.reload()')
    await gate(step, 'the side panel is back with the default widths', `document.querySelector(${JSON.stringify(SIDE)}) !== null`, 15000)
    await sleep(800)
  }
  const squeezeAt = async (width: number, height: number) => {
    const t = `${String(width)}x${String(height)}`
    await setWindow(width, height)
    await resetSizes()
    const before = { panel: await panelWidth(), sidebar: await sidebarWidth(), rail: await page.eval<number>(widthOf('nav[aria-label="App"]')) }
    const oldLimit = width - before.rail - MAIN_MIN - before.sidebar
    if (width === 1440) await shot('panel-before-far-left-1440')
    await dragHandle(-3000)
    const far = { panel: await panelWidth(), sidebar: await sidebarWidth(), main: await mainWidth(), max: await page.eval<string>('document.querySelector("[data-resize-id=panel]").getAttribute("aria-valuemax")') }
    if (width === 1440) await shot('panel-after-far-left-1440')
    check(`${t}: dragging the panel left goes past the old limit of ${String(oldLimit)} px`, far.panel > oldLimit && far.panel > before.panel, { before, oldLimit, far })
    check(`${t}: the sidebar is squeezed down to ${String(SIDEBAR_MIN)} and the main column keeps ${String(MAIN_MIN)}`, far.sidebar === SIDEBAR_MIN && far.main === MAIN_MIN, far)
    check(`${t}: aria-valuemax is the reachable maximum and the panel is on it`, String(far.panel) === far.max, far)
    await sleep(600)
    const stored = await savedSizes()
    check(`${t}: both widths are saved`, stored.panel === far.panel && stored.sidebar === SIDEBAR_MIN, { stored, far })
    await dragHandle(300)
    const back = { panel: await panelWidth(), main: await mainWidth() }
    check(`${t}: dragging back right shrinks the panel`, back.panel === far.panel - 300 && back.main === far.main + 300, { far, back })
    await dragHandle(-3000)
    await sleep(600)
    await page.eval('location.reload()')
    await gate(step, `${t}: the side panel is back after a reload`, `document.querySelector(${JSON.stringify(SIDE)}) !== null`, 15000)
    await sleep(800)
    const kept = { panel: await panelWidth(), sidebar: await sidebarWidth() }
    check(`${t}: after a reload both widths are kept`, kept.panel === far.panel && kept.sidebar === SIDEBAR_MIN, { kept, far })
  }

  await sleep(500)
  await page.goto(`${base}#/sessions/${session}`)
  await page.eval('location.reload()')
  await gate(step, 'the side panel is back after a reload', `document.querySelector(${JSON.stringify(SIDE)}) !== null`, 15000)
  await sleep(800)
  const persisted = await panelWidth()
  check('the dragged width persists after a reload', persisted === wide.panel, { wide: wide.panel, persisted })
  await shot('panel-after-reload-1920')
  await squeezeAt(1366, 768)
  await squeezeAt(1440, 900)
}
