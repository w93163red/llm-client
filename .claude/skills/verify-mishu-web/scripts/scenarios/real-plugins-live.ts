import { apiStatus, becomes, entryCount, holds, openPlugins, stateOf, switchOf, withOwnServer } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

const PROBLEM = '[data-testid="plugins-stream-problem"]'

const post = (url: string, path: string) => fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withOwnServer(info, 'live', {}, async (server) => {
    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    await page.eval('window.__pageLoadedOnce = true')
    check('the page listed the plugins without ever requesting GET /api/plugins', (await entryCount(page, '/api/plugins')) === 0)

    await apiStatus(page, 'POST', '/api/plugins/terminal/disable', {})
    check('a change made by another request shows up on the page by itself', await becomes(page, 'terminal', 'disabled'))
    check('and still no list request was made, so nothing polls', (await entryCount(page, '/api/plugins')) === 0)

    await server.stop()
    check('while the server is gone the page says so', await holds(page, `document.querySelector(${JSON.stringify(PROBLEM)}) !== null`, 15000))
    check('and keeps the last list', (await stateOf(page, 'terminal')) === 'disabled' && ((await page.text(PROBLEM)) ?? '').includes('Showing the last list'))
    await shot('stream-down')

    await server.start()
    check('when the server is back the stream reconnects and the notice goes away', await holds(page, `document.querySelector(${JSON.stringify(PROBLEM)}) === null`, 20000))
    check('the saved choice came back through the reconnect', (await stateOf(page, 'terminal')) === 'disabled')

    await post(server.url, '/api/plugins/agent-comms/disable')
    check('a change after the reconnect still arrives', await becomes(page, 'agent-comms', 'disabled'))
    check('the page was never reloaded', await page.eval<boolean>('window.__pageLoadedOnce === true'))

    await page.click(switchOf('agent-comms'))
    check('the switch still works after the reconnect', await becomes(page, 'agent-comms', 'active'))
    await shot('after-reconnect')
  })
}
