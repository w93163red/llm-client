import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from './cdp.ts'
import { startFakeSession } from './scenario.ts'
import type { RealSession, ScenarioContext } from './scenario.ts'

export const SECRET_PDF = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'secret.pdf')
export const SECRET_PDF_BYTES = readFileSync(SECRET_PDF).length

export async function gotoFresh(page: Page, url: string): Promise<void> {
  await page.goto('about:blank')
  await page.goto(url)
}

export async function startFreshFakeSession({ page, base, run, message }: Pick<ScenarioContext, 'page' | 'base' | 'run'> & { message: string }): Promise<RealSession> {
  await page.goto('about:blank')
  return startFakeSession({ page, base, run, message })
}

export const MENU = '[data-testid="completion-menu"]'
export const OPTION = '[data-testid="completion-option"]'
export const NOTE = '[data-testid="completion-note"]'
export const GHOST = '[data-testid="completion-ghost"]'
export const MENTION_CHIP = '[data-testid="mention-chip"]'
export const PDF_CHIP = '[data-testid="pdf-chip"]'
export const ATTACH_INPUT = '[data-testid="attach-input"]'

const CARET_END = (selector: string) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.setSelectionRange(el.value.length, el.value.length) })()`

export const menuRows = (page: Page): Promise<string[]> => page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(OPTION)})].map((row) => row.getAttribute('title') ?? row.querySelector('span').textContent)`)

export const menuDescriptions = (page: Page): Promise<string[]> => page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(OPTION)})].map((row) => row.children[1].textContent)`)

export const activeRow = (page: Page): Promise<number> => page.eval<number>(`[...document.querySelectorAll(${JSON.stringify(OPTION)})].findIndex((row) => row.getAttribute('aria-selected') === 'true')`)

export const menuKind = (page: Page): Promise<string | null> => page.eval<string | null>(`document.querySelector(${JSON.stringify(MENU)})?.dataset.kind ?? null`)

export const fieldValue = (page: Page, selector: string): Promise<string> => page.eval<string>(`document.querySelector(${JSON.stringify(selector)}).value`)

export const keyDown = (page: Page) => page.pressChord('ArrowDown', 'ArrowDown', 40, 0)
export const keyUp = (page: Page) => page.pressChord('ArrowUp', 'ArrowUp', 38, 0)
export const keyTab = (page: Page) => page.pressChord('Tab', 'Tab', 9, 0)
export const keyEscape = (page: Page) => page.pressChord('Escape', 'Escape', 27, 0)

export async function typeAtEnd(page: Page, selector: string, text: string): Promise<void> {
  await page.eval(CARET_END(selector))
  await page.send('Input.insertText', { text })
}

async function deleteBackward(page: Page): Promise<void> {
  const key = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, commands: ['deleteBackward'] })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}

export async function backspace(page: Page, selector: string, count: number): Promise<void> {
  await page.eval(CARET_END(selector))
  for (let i = 0; i < count; i++) await deleteBackward(page)
}

export async function clearField(page: Page, selector: string): Promise<void> {
  await page.click(selector)
  await page.eval(`document.querySelector(${JSON.stringify(selector)}).select()`)
  await deleteBackward(page)
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}).value === ''`)
}

export interface View {
  readonly name: string
  readonly width: number
  readonly height: number
}

export const WIDE: View = { name: '', width: 1440, height: 900 }
export const NARROW: View = { name: 'narrow-', width: 360, height: 800 }

const TWO_FRAMES = 'new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(true) }) }) })'

export async function setView(page: Page, view: View): Promise<void> {
  await page.send('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: false })
  await page.eval(TWO_FRAMES)
}

interface Edge {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

interface Layout {
  readonly viewport: number
  readonly pageWidth: number
  readonly composer: Edge | null
  readonly field: Edge | null
  readonly menu: Edge | null
}

const LAYOUT = `(() => {
  const edge = (selector) => {
    const el = document.querySelector(selector)
    if (el === null) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  }
  return {
    viewport: window.innerWidth,
    pageWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    composer: edge('[data-testid="composer"], [data-testid="new-composer"]'),
    field: edge('textarea[aria-label="Message"]'),
    menu: edge('[data-testid="completion-menu"], [data-testid="completion-note"]'),
  }
})()`

const HIDE_SIDEBAR = '[aria-label="Hide sidebar"]'
const SHOW_SIDEBAR = '[aria-label="Show sidebar"]'
const CLOSE_PANEL = '[aria-label="Close side panel"]'
const SHOW_PANEL = '[aria-label="Show side panel"]'

async function clickIfThere(page: Page, selector: string): Promise<boolean> {
  if ((await page.count(selector)) === 0) return false
  await page.click(selector)
  return true
}

export interface Shell {
  readonly width: number
}

export interface SnapOptions {
  readonly keepPanel?: boolean
  readonly shell?: Shell
}

const FIELD_FOCUSED = 'document.activeElement?.matches?.(\'textarea[aria-label="Message"]\') === true'
const FOCUS_FIELD = 'document.querySelector(\'textarea[aria-label="Message"]\')?.focus()'

const MENU_OPEN = `document.querySelector(${JSON.stringify(MENU)}) !== null || document.querySelector(${JSON.stringify(NOTE)}) !== null`

async function refocusField(page: Page, menuWasOpen: boolean): Promise<void> {
  await page.eval(FOCUS_FIELD)
  if (menuWasOpen) await page.waitFor(MENU_OPEN, 5000)
}

async function enterNarrow(page: Page, keepPanel: boolean): Promise<() => Promise<void>> {
  const focused = await page.eval<boolean>(FIELD_FOCUSED)
  const menuWasOpen = focused && (await page.eval<boolean>(MENU_OPEN))
  await setView(page, NARROW)
  const hidSidebar = await clickIfThere(page, HIDE_SIDEBAR)
  const hidPanel = !keepPanel && (await clickIfThere(page, CLOSE_PANEL))
  await page.eval('window.scrollTo(0, 0)')
  if (focused) await refocusField(page, menuWasOpen)
  return async () => {
    if (hidSidebar) await clickIfThere(page, SHOW_SIDEBAR)
    if (hidPanel) await clickIfThere(page, SHOW_PANEL)
    if (focused) await refocusField(page, menuWasOpen)
  }
}

export async function measureShell(page: Page): Promise<Shell> {
  const leave = await enterNarrow(page, false)
  const layout = await page.eval<Layout>(LAYOUT)
  await leave()
  await setView(page, WIDE)
  return { width: layout.pageWidth }
}

export async function snapEveryView({ page, shot, check }: Pick<ScenarioContext, 'page' | 'shot' | 'check'>, label: string, { keepPanel = false, shell }: SnapOptions = {}): Promise<void> {
  for (const view of [WIDE, NARROW]) {
    const narrow = view === NARROW
    let leave = async () => {}
    if (narrow) leave = await enterNarrow(page, keepPanel)
    else await setView(page, view)
    const layout = await page.eval<Layout>(LAYOUT)
    const where = `${label} at ${String(view.width)} px`
    const allowed = narrow && shell !== undefined ? Math.max(layout.viewport, shell.width) : layout.viewport
    check(`${where}: the page is no wider than the shell without any attachment or menu (${String(allowed)} px)`, layout.pageWidth <= allowed, layout)
    if (layout.composer !== null) check(`${where}: the composer is no wider than the window and starts inside it`, layout.composer.right - layout.composer.left <= layout.viewport && layout.composer.left >= 0, layout.composer)
    if (layout.menu !== null && layout.field !== null) {
      check(`${where}: the menu sits clear of the text field, so what you type stays visible`, layout.menu.bottom <= layout.field.top + 1 || layout.menu.top >= layout.field.bottom - 1, { menu: layout.menu, field: layout.field })
      check(`${where}: the menu is fully inside the window`, layout.menu.left >= 0 && layout.menu.right <= layout.viewport && layout.menu.top >= 0, layout.menu)
    }
    for (const theme of ['light', 'dark'] as const) {
      await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
      await shot(`${label}-${view.name}${theme}`)
    }
    await page.eval('document.documentElement.dataset.theme = "light"')
    await leave()
  }
  await setView(page, WIDE)
}
