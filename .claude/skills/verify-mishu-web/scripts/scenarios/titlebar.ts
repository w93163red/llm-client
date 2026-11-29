import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import type { Page } from '../cdp.ts'

const SHELL_BRIDGE = `
  window.__posts = []
  window.webkit = { messageHandlers: { external: { postMessage: (message) => window.__posts.push(message) } } }
`

const styleOf = (selector: string, property: string) =>
  `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el === null ? null : getComputedStyle(el).getPropertyValue(${JSON.stringify(property)}).trim() })()`

const header = 'main > header'
const crumb = '[data-testid="session-title"]'
const sidebarTop = 'aside[aria-label=Sessions] > div:first-child'
const strip = '[data-testid="rail-drag"]'

async function pointerOn(page: Page, selector: string): Promise<{ x: number; y: number }> {
  return page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
}

async function mouse(page: Page, type: string, point: { x: number; y: number }, extra: Record<string, unknown> = {}): Promise<void> {
  await page.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1, ...extra })
}

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector(header)
  await page.waitForSelector(crumb)
  check('plain browser: html carries no data-shell', (await page.eval('document.documentElement.dataset.shell')) === undefined)
  check('plain browser: the main header is not a drag region', (await page.eval(styleOf(header, '--wails-draggable'))) === '')
  check('plain browser: the main header keeps its 16px left padding', (await page.eval(styleOf(header, 'padding-left'))) === '16px')
  check('plain browser: the sidebar header keeps its 10px padding', (await page.eval(styleOf(sidebarTop, 'padding-left'))) === '10px')
  check('plain browser: the rail drag strip is not displayed', (await page.eval(styleOf(strip, 'display'))) === 'none')
  await page.click('button[aria-label="Hide sidebar"]')
  await page.waitForSelector('button[aria-label="Show sidebar"]')
  check('plain browser: with the sidebar collapsed the header padding is still 16px', (await page.eval(styleOf(header, 'padding-left'))) === '16px')
  await shot('browser-collapsed')

  const userAgent = await page.eval<string>('navigator.userAgent')
  const macUserAgent = userAgent.replace(/\([^)]*\)/, '(Macintosh; Intel Mac OS X 10_15_7)')
  await page.send('Network.setUserAgentOverride', { userAgent: macUserAgent })
  const registered = (await page.send('Page.addScriptToEvaluateOnNewDocument', { source: SHELL_BRIDGE })) as { identifier: string }
  try {
    await page.reload()
    await page.waitForSelector(header)
    await page.waitForSelector(crumb)
    check('shell: html carries data-shell=macos', (await page.eval('document.documentElement.dataset.shell')) === 'macos')
    check('shell: the page tells the shell it can take scripts', JSON.stringify(await page.eval('window.__posts')) === '["wails:runtime:ready"]', await page.eval('window.__posts'))
    await page.eval('window.__posts.length = 0')
    check('shell: the main header is a drag region', (await page.eval(styleOf(header, '--wails-draggable'))) === 'drag')
    check('shell: the breadcrumb text inside it drags too', (await page.eval(styleOf(crumb, '--wails-draggable'))) === 'drag')
    check('shell: the Review changes button inside it is no-drag', (await page.eval(styleOf(`${header} button[aria-label="Review changes"]`, '--wails-draggable'))) === 'no-drag')
    check('shell: the Hide side panel button is no-drag', (await page.eval(styleOf(`${header} button[aria-label$="side panel"]`, '--wails-draggable'))) === 'no-drag')
    check('shell: the sidebar header is a drag region and its button is no-drag', (await page.eval(styleOf(sidebarTop, '--wails-draggable'))) === 'drag' && (await page.eval(styleOf(`${sidebarTop} button`, '--wails-draggable'))) === 'no-drag')
    check('shell: the sidebar header leaves 22px for the traffic lights (78 - 56)', (await page.eval(styleOf(sidebarTop, 'padding-left'))) === '22px')
    check('shell: the main header keeps 16px while the sidebar is open', (await page.eval(styleOf(header, 'padding-left'))) === '16px')
    check('shell: the rail has a drag strip at the very top', (await page.eval(styleOf(strip, '--wails-draggable'))) === 'drag' && (await page.eval(`JSON.stringify((({ top, left, width, height }) => ({ top, left, width, height }))(document.querySelector(${JSON.stringify(strip)}).getBoundingClientRect()))`)) === '{"top":0,"left":0,"width":56,"height":52}')
    check('shell: the rail buttons are not drag regions', (await page.eval(styleOf('nav[aria-label=App] button', '--wails-draggable'))) === '')
    check('shell: the header starts at the top edge of the window', (await page.eval(`document.querySelector(${JSON.stringify(header)}).getBoundingClientRect().top`)) === 0)

    const title = await pointerOn(page, crumb)
    await mouse(page, 'mousePressed', title, { buttons: 1 })
    await mouse(page, 'mouseMoved', { x: title.x + 12, y: title.y }, { buttons: 1 })
    await mouse(page, 'mouseReleased', { x: title.x + 12, y: title.y })
    check('shell: pressing and moving on the breadcrumb sends wails:drag', JSON.stringify(await page.eval('window.__posts')) === '["wails:drag"]', await page.eval('window.__posts'))

    await page.eval('window.__posts.length = 0')
    const review = await pointerOn(page, `${header} button[aria-label="Review changes"]`)
    await mouse(page, 'mousePressed', review, { buttons: 1 })
    await mouse(page, 'mouseMoved', { x: review.x + 2, y: review.y }, { buttons: 1 })
    await mouse(page, 'mouseReleased', review)
    check('shell: pressing and moving on a button sends nothing', JSON.stringify(await page.eval('window.__posts')) === '[]', await page.eval('window.__posts'))

    await page.eval('window.__posts.length = 0')
    for (const clickCount of [1, 2]) {
      await mouse(page, 'mousePressed', title, { clickCount, buttons: 1 })
      await mouse(page, 'mouseReleased', title, { clickCount })
    }
    check('shell: a double click on the header asks the shell to zoom the window', JSON.stringify(await page.eval('window.__posts')) === '["mishu:titlebar:doubleclick"]', await page.eval('window.__posts'))
    await shot('shell-open')

    await page.eval('window.dispatchEvent(new CustomEvent("mishu:window", { detail: { fullscreen: true } }))')
    check('shell, full screen: the sidebar header drops the traffic light padding (10px)', (await page.eval(styleOf(sidebarTop, 'padding-left'))) === '10px')
    check('shell, full screen: data-shell stays so the drag regions stay', (await page.eval('document.documentElement.dataset.shell')) === 'macos')
    await shot('shell-fullscreen')
    await page.eval('window.dispatchEvent(new CustomEvent("mishu:window", { detail: { fullscreen: false } }))')
    check('shell, leaving full screen: the 22px comes back', (await page.eval(styleOf(sidebarTop, 'padding-left'))) === '22px')

    await page.click('button[aria-label="Hide sidebar"]')
    await page.waitForSelector('button[aria-label="Show sidebar"]')
    check('shell: with the sidebar collapsed the main header leaves 22px for the traffic lights', (await page.eval(styleOf(header, 'padding-left'))) === '22px')
    check('shell: the Show sidebar button sits clear of them', (await page.eval(`document.querySelector('button[aria-label="Show sidebar"]').getBoundingClientRect().left`)) === 78)
    await page.eval('window.dispatchEvent(new CustomEvent("mishu:window", { detail: { fullscreen: true } }))')
    check('shell, full screen: the collapsed main header is back to its 16px', (await page.eval(styleOf(header, 'padding-left'))) === '16px')
    await page.eval('window.dispatchEvent(new CustomEvent("mishu:window", { detail: { fullscreen: false } }))')
    await shot('shell-collapsed')
  } finally {
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: registered.identifier })
    await page.send('Network.setUserAgentOverride', { userAgent })
  }
}
