import { hashPassword } from '../../../../../apps/server/src/auth/password.ts'
import { gate, sleep } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { apiStatus, withOwnServer } from '../plugins.ts'

const PASSWORD = 'verify web login 7'
const NOTICE = '[data-testid="login-notice"]'
const SIGN_OUT = '[data-testid="rail-sign-out"]'
const ENDED = '[data-testid="session-ended"]'
const FIELD = '#password'
const where = 'location.pathname + location.search'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  const hash = await hashPassword(PASSWORD)
  await withOwnServer(info, 'login', { env: { MISHU_HASHED_PASSWORD: hash }, readyPath: '/healthz' }, async (server) => {
    await page.emulateColorScheme('light')
    await page.goto(`${server.url}/`)
    await gate(step, 'the app address sends a browser without a session to the login page, remembering where it was going', `${where} === "/login?to=%2F"`)
    check('the login page has a password field and a Sign in button', (await page.count(`${FIELD}[type="password"]`)) === 1 && (await page.count('button[type="submit"]')) === 1)
    check('the session API is closed without a cookie', (await fetch(`${server.url}/api/sessions`)).status === 401)
    await shot('login-light')
    await page.emulateColorScheme('dark')
    await page.goto(`${server.url}/login?to=%2F`)
    const dark = await page.eval<string>('getComputedStyle(document.body).backgroundColor')
    check('the login page follows a dark OS', dark === 'oklch(0.145 0 0)', dark)
    await shot('login-dark')
    await page.emulateColorScheme('light')

    await page.goto(`${server.url}/login?to=%2F`)
    await page.type(FIELD, 'not the password')
    await page.pressEnter()
    await gate(step, 'a wrong password shows an error and stays on the login page', `document.querySelector('${NOTICE}')?.textContent === "Incorrect password." && location.pathname === "/login"`)
    await shot('login-wrong-password')

    await page.type(FIELD, PASSWORD)
    await page.pressEnter()
    await gate(step, 'the right password opens the app', `location.pathname === "/" && document.querySelector('${SIGN_OUT}') !== null`, 15000)
    check('the session API answers the signed-in page', (await apiStatus(page, 'GET', '/api/sessions')).status === 200)
    const cookie = await page.eval<string>('document.cookie')
    check('the session cookie is not readable by page scripts (HttpOnly)', !cookie.includes('mishu_session'), cookie)
    await shot('app-signed-in-light')
    await page.emulateColorScheme('dark')
    await page.reload()
    await page.waitForSelector(SIGN_OUT)
    await shot('app-signed-in-dark')
    await page.emulateColorScheme('light')

    await page.click(SIGN_OUT)
    await gate(step, 'Sign out goes to the login page', `location.pathname === "/login"`)
    await page.goto(`${server.url}/`)
    await gate(step, 'and the app is closed again', `${where} === "/login?to=%2F"`)

    await page.type(FIELD, PASSWORD)
    await page.pressEnter()
    await gate(step, 'signing in again works', `document.querySelector('${SIGN_OUT}') !== null`, 15000)

    await server.stop()
    await sleep(500)
    await server.start()
    await gate(step, 'when the server forgets the session (a restart), the open page says the session ended', `document.querySelector('${ENDED}') !== null`, 20000)
    await shot('session-ended-real-light')
    await page.emulateColorScheme('dark')
    await shot('session-ended-real-dark')
    await page.emulateColorScheme('light')
    await page.click('[data-testid="session-ended-signin"]')
    await gate(step, 'Sign in leads to the login page with the notice that the session ended', `location.pathname === "/login" && document.querySelector('${NOTICE}')?.textContent.startsWith("Your session ended")`)
    await page.type(FIELD, PASSWORD)
    await page.pressEnter()
    await gate(step, 'and signing in brings the user back to the app', `location.pathname === "/" && document.querySelector('${SIGN_OUT}') !== null && document.querySelector('${ENDED}') === null`, 15000)
  })
}
