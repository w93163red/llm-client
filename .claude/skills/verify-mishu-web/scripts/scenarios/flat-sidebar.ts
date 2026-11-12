import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const SEARCH = 'aside[aria-label=Sessions] label:has(input[aria-label="Search sessions"])'
const WIDGET = '[data-testid="bridge-widget"]'
const INPUT = 'input[aria-label="Search sessions"]'

const style = (selector: string, property: string) =>
  `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).getPropertyValue(${JSON.stringify(property)})`

const FOCUS_RING = { light: 'rgb(65, 118, 230)', dark: 'rgb(122, 170, 255)' } as const

async function sidebarShot(page: Page, dir: string, label: string): Promise<void> {
  const box = await page.eval<{ x: number; y: number; width: number; height: number }>(
    'JSON.parse(JSON.stringify(document.querySelector("aside[aria-label=Sessions]").getBoundingClientRect()))',
  )
  const { data } = (await page.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } })) as { data: string }
  writeFileSync(join(dir, `${label}.png`), Buffer.from(data, 'base64'))
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const dir = join(dirname(info.data), 'flat-sidebar')
  for (const theme of ['light', 'dark'] as const) {
    await page.goto(mockUrl(base, `&theme=${theme}`))
    await page.waitForSelector(SEARCH)
    await page.waitForSelector(WIDGET)
    await page.waitFor(`document.querySelector(${JSON.stringify(WIDGET)}).textContent.includes("agents available")`)

    const fill = await page.eval<string>(style(SEARCH, 'background-color'))
    const rest = await page.eval<string>(style(SEARCH, 'box-shadow'))
    check(`${theme}: the search field has a subtle fill, not transparent`, fill !== 'rgba(0, 0, 0, 0)' && fill !== 'transparent', fill)
    check(`${theme}: the search field is flat at rest, no inset ring`, !rest.includes('inset') && rest === 'none', rest)
    check(`${theme}: the search field keeps its icon and placeholder`, await page.eval<boolean>(`document.querySelector(${JSON.stringify(SEARCH)}).querySelector("svg") !== null && document.querySelector(${JSON.stringify(INPUT)}).placeholder === "Search sessions"`))

    const widgetFill = await page.eval<string>(style(WIDGET, 'background-color'))
    const widgetShadow = await page.eval<string>(style(WIDGET, 'box-shadow'))
    check(`${theme}: the bridge row has no background layer`, widgetFill === 'rgba(0, 0, 0, 0)', widgetFill)
    check(`${theme}: the bridge row has no inset ring or shadow`, widgetShadow === 'none', widgetShadow)
    check(`${theme}: the bridge row reads Agent bridge with the agent count`, await page.eval<boolean>(`/Agent bridge/.test(document.querySelector(${JSON.stringify(WIDGET)}).textContent) && /\\d+ agents available/.test(document.querySelector(${JSON.stringify(WIDGET)}).textContent)`))
    await sidebarShot(page, dir, `${theme}-sidebar-rest`)
    await shot(`${theme}-rest`)

    await page.click(INPUT)
    await page.waitFor(`document.activeElement === document.querySelector(${JSON.stringify(INPUT)})`)
    const focused = await page.eval<string>(style(SEARCH, 'box-shadow'))
    check(`${theme}: focus draws a ring in the accent colour`, focused.includes(FOCUS_RING[theme]) && !focused.includes('inset'), focused)
    await sidebarShot(page, dir, `${theme}-sidebar-focus`)
    await shot(`${theme}-focus`)
  }
}
