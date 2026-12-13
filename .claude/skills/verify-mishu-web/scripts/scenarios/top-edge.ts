import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import type { Page } from '../cdp.ts'

const SHELL_BRIDGE = 'window.webkit = { messageHandlers: { external: { postMessage: () => {} } } }'

const header = 'main > header'
const railButton = 'nav[aria-label=App] button'
const sidebar = 'aside[aria-label=Sessions]'
const brand = `${sidebar} > div:nth-child(2)`
const search = `${sidebar} [data-slot="input-group"]`
const hide = 'button[aria-label="Hide sidebar"]'
const show = 'button[aria-label="Show sidebar"]'

interface View {
  readonly name: string
  readonly width: number
  readonly height: number
}

const VIEWS: readonly View[] = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'narrow', width: 360, height: 800 },
]

const THEMES = ['light', 'dark'] as const

interface Geometry {
  readonly railButtonTop: number
  readonly railBorderTop: string
  readonly headerTop: number
  readonly headerHeight: number
  readonly brandTop: number | null
  readonly brandHeight: number | null
  readonly hideCentreY: number | null
  readonly searchTop: number | null
}

function geometry(page: Page): Promise<Geometry> {
  return page.eval<Geometry>(`(() => {
    const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null
    const rail = document.querySelector(${JSON.stringify(railButton)}).parentElement
    const brand = rect(${JSON.stringify(brand)})
    const hide = rect(${JSON.stringify(hide)})
    const search = rect(${JSON.stringify(search)})
    const header = document.querySelector(${JSON.stringify(header)}).getBoundingClientRect()
    return {
      railButtonTop: document.querySelector(${JSON.stringify(railButton)}).getBoundingClientRect().top,
      railBorderTop: getComputedStyle(rail, '::after').top,
      headerTop: header.top,
      headerHeight: header.height,
      brandTop: brand === null ? null : brand.top,
      brandHeight: brand === null ? null : brand.height,
      hideCentreY: hide === null ? null : hide.top + hide.height / 2,
      searchTop: search === null ? null : search.top,
    }
  })()`)
}

async function setView(page: Page, view: View): Promise<void> {
  await page.send('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: false })
  await page.eval('new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(true) }) }) })')
}

export const run: Scenario = async ({ page, base, shot, check }) => {
  try {
    for (const shell of [false, true]) {
      const where = shell ? 'shell' : 'browser'
      const id = shell
        ? ((await page.send('Page.addScriptToEvaluateOnNewDocument', { source: SHELL_BRIDGE })) as { identifier: string }).identifier
        : null
      try {
        for (const view of VIEWS) {
          await setView(page, view)
          for (const theme of THEMES) {
            const label = `${where}, ${view.name}, ${theme}`
            const stem = `${where}-${view.name}-${theme}`
            await page.goto(mockUrl(base, `&theme=${theme}`))
            await page.waitForSelector(header)
            await page.waitForSelector(hide)
            check(`${label}: data-shell is ${shell ? 'macos' : 'absent'}`, (await page.eval('document.documentElement.dataset.shell')) === (shell ? 'macos' : undefined))
            const open = await geometry(page)
            await shot(`${stem}-open`)
            check(`${label}, sidebar open: the rail's first button is ${shell ? 'under the 60px band' : 'centred on the 52px header, 8px from the top'}`, open.railButtonTop === (shell ? 60 : 8), open.railButtonTop)
            check(`${label}, sidebar open: the rail border starts ${shell ? '52px down' : 'at the top edge'}`, open.railBorderTop === (shell ? '52px' : '0px'), open.railBorderTop)
            check(`${label}, sidebar open: the brand row starts ${shell ? 'under the 52px band' : 'at the top edge and is 52px tall'}`, open.brandTop === (shell ? 52 : 0) && open.brandHeight === (shell ? 36 : 52), [open.brandTop, open.brandHeight])
            check(`${label}, sidebar open: the Hide sidebar button is centred on the 52px header line`, open.hideCentreY === 26, open.hideCentreY)
            check(`${label}, sidebar open: the search field sits ${shell ? '132' : '96'}px down`, open.searchTop === (shell ? 132 : 96), open.searchTop)
            check(`${label}, sidebar open: the main header starts at the top edge and is 52px tall`, open.headerTop === 0 && open.headerHeight === 52, [open.headerTop, open.headerHeight])
            await page.click(hide)
            await page.waitForSelector(show)
            const collapsed = await geometry(page)
            await shot(`${stem}-collapsed`)
            check(`${label}, sidebar collapsed: the rail's first button and border are where they were open`, collapsed.railButtonTop === open.railButtonTop && collapsed.railBorderTop === open.railBorderTop, [collapsed.railButtonTop, collapsed.railBorderTop])
            check(`${label}, sidebar collapsed: the main header starts at the top edge`, collapsed.headerTop === 0, collapsed.headerTop)
          }
        }
      } finally {
        if (id !== null) await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id })
      }
    }
  } finally {
    await setView(page, VIEWS[0] as View)
  }
}
