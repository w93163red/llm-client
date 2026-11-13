import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome } from '../../../verify-mishu-web/scripts/cdp.ts'

const [url, outDir] = process.argv.slice(2)
const password = process.env['HEADLESS_PASSWORD']
if (url === undefined || outDir === undefined || password === undefined) {
  console.error('usage: HEADLESS_PASSWORD=... headless-browser.ts <url> <out dir>')
  process.exit(2)
}

mkdirSync(outDir, { recursive: true })
const pidFile = join(outDir, 'chrome.pid')
const browser = await launchChrome({ pidFile })
const { page } = browser
let failures = 0
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

try {
  await page.emulateColorScheme('light')
  await page.goto(`${url}/`)
  await page.waitFor('location.pathname === "/login"', 10000)
  check('the browser is sent to the login page', true)
  await page.screenshot(join(outDir, 'login-light.png'))
  await page.emulateColorScheme('dark')
  await page.goto(`${url}/login`)
  await page.screenshot(join(outDir, 'login-dark.png'))
  await page.emulateColorScheme('light')
  await page.goto(`${url}/login`)
  await page.type('#password', password)
  await page.pressEnter()
  await page.waitFor('location.pathname === "/" && document.querySelector("[data-testid=rail-sign-out]") !== null', 20000)
  check('the password signs the browser in and the app shows its sign out button', true)
  await page.screenshot(join(outDir, 'app-light.png'))
  await page.emulateColorScheme('dark')
  await page.reload()
  await page.waitForSelector('[data-testid="rail-sign-out"]', 20000)
  await page.screenshot(join(outDir, 'app-dark.png'))
  check('the app is signed in after a reload (dark)', true)
  await page.click('[data-testid="rail-sign-out"]')
  await page.waitFor('location.pathname === "/login"', 10000)
  check('Sign out returns to the login page', true)
} catch (error) {
  check(`the browser drive ran to the end: ${error instanceof Error ? error.message : String(error)}`, false)
  await page.screenshot(join(outDir, 'failure.png'))
} finally {
  browser.stop()
  rmSync(pidFile, { force: true })
}
process.exit(failures === 0 ? 0 : 1)
