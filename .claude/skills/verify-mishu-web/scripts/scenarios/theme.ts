import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const attr = 'document.documentElement.getAttribute("data-theme")'
const bg = 'getComputedStyle(document.body).backgroundColor'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base))
  await page.eval('localStorage.removeItem("mishu.theme")')
  await page.emulateColorScheme('dark')
  await page.goto(mockUrl(base))
  await page.waitForSelector('[data-testid="theme-toggle"]')
  check('system theme follows the OS (dark) with no data-theme', (await page.eval(attr)) === null && (await page.eval(bg)) === 'rgb(21, 21, 23)', await page.eval(bg))
  await shot('system-dark')

  await page.click('[data-testid="theme-toggle"]')
  await page.waitFor(`${attr} === "light"`)
  check('first click: light wins over the OS and is saved', (await page.eval(bg)) === 'rgb(255, 255, 255)' && (await page.eval('localStorage.getItem("mishu.theme")')) === 'light')
  await shot('forced-light')

  await page.click('[data-testid="theme-toggle"]')
  await page.waitFor(`${attr} === "dark"`)
  check('second click: dark', (await page.eval(bg)) === 'rgb(21, 21, 23)')

  await page.emulateColorScheme('light')
  await page.goto(mockUrl(base))
  await page.waitForSelector('[data-testid="theme-toggle"]')
  check('the choice survives a reload', (await page.eval(attr)) === 'dark' && (await page.eval(bg)) === 'rgb(21, 21, 23)')

  await page.click('[data-testid="theme-toggle"]')
  await page.waitFor(`${attr} === null`)
  check('third click returns to system', (await page.eval('localStorage.getItem("mishu.theme")')) === 'system')
}
