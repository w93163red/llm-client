import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const DIALOG = '[data-testid="session-ended"]'
const SIGN_OUT = '[data-testid="rail-sign-out"]'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.emulateColorScheme('light')
  await page.goto(mockUrl(base))
  await page.waitForSelector('[data-testid="session-row"]')
  check('a server that wants no sign-in shows no sign out button', (await page.count(SIGN_OUT)) === 0)

  await page.goto(mockUrl(base, '&auth=1'))
  await page.waitForSelector(SIGN_OUT)
  check('a server that wants a sign-in shows a sign out button', (await page.count(SIGN_OUT)) === 1)
  check('and no notice while the session lives', (await page.count(DIALOG)) === 0)
  await shot('signed-in-light')

  await page.goto(mockUrl(base, '&expire=1500'))
  await page.waitForSelector('[data-testid="session-row"]')
  await page.waitForSelector(DIALOG, 8000)
  check('when the session ends, a dialog covers the app', (await page.eval<string | null>(`document.querySelector('${DIALOG}')?.getAttribute('role')`)) === 'alertdialog')
  check('it says the session ended', ((await page.text(DIALOG)) ?? '').includes('Your session ended'))
  const href = await page.eval<string>('document.querySelector("[data-testid=session-ended-signin]").getAttribute("href")')
  check('Sign in leads to the login page with the way back', href.startsWith('/login?expired=1&to='), href)
  check('the Sign in link has the focus', await page.eval<boolean>('document.activeElement === document.querySelector("[data-testid=session-ended-signin]")'))
  await shot('session-ended-light')

  await page.emulateColorScheme('dark')
  await page.goto(mockUrl(base, '&expire=1500&theme=dark'))
  await page.waitForSelector(DIALOG, 8000)
  await shot('session-ended-dark')
  check('the dialog is readable in the dark theme', (await page.eval<string>(`getComputedStyle(document.querySelector('${DIALOG}')).backgroundColor`)) !== 'rgba(0, 0, 0, 0)')
}
