import { hashPassword } from '../../../../../apps/server/src/auth/password.ts'
import { gate } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { apiStatus, shown, withOwnServer } from '../plugins.ts'
import { buildDemoWeb, chunkRequests, railEntry } from '../plugin-ui.ts'

const PASSWORD = 'verify plugin ui 4'
const PAGE = '[data-testid="plugin-page"] [data-testid="vud-page"]'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  const demo = buildDemoWeb(info, 'plugin-ui-headless')
  const hash = await hashPassword(PASSWORD)
  await withOwnServer(info, 'plugin-ui-headless', { webDir: demo.dist, env: { MISHU_HASHED_PASSWORD: hash }, readyPath: '/healthz' }, async (server) => {
    const chunkUrl = `${server.url}/assets/${demo.chunk}`
    const bare = await fetch(chunkUrl, { redirect: 'manual' })
    check('the plugin chunk is closed without a session', bare.status !== 200 && !(await bare.text()).includes('verify-ui-demo-marker'), bare.status)

    await page.goto(`${server.url}/login?to=%2F`)
    await page.type('#password', PASSWORD)
    await page.pressEnter()
    await gate(step, 'the password opens the app', `location.pathname === "/" && document.querySelector('[data-testid="rail-sign-out"]') !== null`, 15000)
    const added = await apiStatus(page, 'POST', '/api/plugins', { path: demo.serverFolder })
    check('the signed-in session adds the plugin', added.status === 200 || added.status === 201, added)
    await gate(step, 'the rail shows the plugin entry', shown(railEntry('demo')), 15000)
    check('the chunk has not been fetched yet', (await chunkRequests(page, demo.chunk)) === 0)

    await page.click(railEntry('demo'))
    await gate(step, 'the browser loads the plugin chunk through the password and mounts the page', shown(PAGE), 15000)
    check('the chunk was fetched once', (await chunkRequests(page, demo.chunk)) === 1)
    const served = await page.eval<{ status: number; type: string | null; marker: boolean }>(`(async () => {
      const r = await fetch(${JSON.stringify(`/assets/${demo.chunk}`)})
      return { status: r.status, type: r.headers.get('content-type'), marker: (await r.text()).includes('verify-ui-demo-marker') }
    })()`)
    check('the signed-in session gets the chunk as JavaScript', served.status === 200 && (served.type ?? '').startsWith('text/javascript') && served.marker, served)
    await shot('plugin-page-behind-password')

    await page.click('[data-testid="rail-sign-out"]')
    await gate(step, 'signing out closes the app and its plugin page', `location.pathname === "/login"`)
    check('the plugin chunk is closed again', (await fetch(chunkUrl, { redirect: 'manual' })).status !== 200)
  })
}
