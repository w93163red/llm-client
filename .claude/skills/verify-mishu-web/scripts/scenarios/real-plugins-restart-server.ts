import { cpSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { alive, sleep } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { apiStatus, becomes, fixtureDir, gone, holds, openPluginsAt, rowSelector, SAFE_MODE_BANNER, shown, stateOf, switchOf, withShellStandIn } from '../plugins.ts'

const RESTART = '[data-testid="restart-server"]'
const RESTARTING = '[data-testid="restarting"]'
const DIALOG = '[data-testid="confirm-restart"]'

async function reached(count: () => number, n: number): Promise<boolean> {
  for (let waited = 0; waited < 5000 && count() < n; waited += 50) await sleep(50)
  return count() === n
}

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withShellStandIn(info, 'restart-server', 2500, async (front) => {
    const folder = join(info.workspace, 'hangs-apply')
    rmSync(folder, { recursive: true, force: true })
    cpSync(fixtureDir(info, 'hangs-apply'), folder, { recursive: true })
    const starts = () => readFileSync(join(folder, 'starts.log'), 'utf8').trim().split('\n').length
    const row = rowSelector('hangs-apply')
    const serverId = () => page.eval<string | null>('document.querySelector("[data-testid=plugins-page]")?.dataset.server ?? null')
    const changedFrom = (id: string | null) => `document.querySelector("[data-testid=plugins-page]")?.dataset.server !== ${JSON.stringify(id)} && document.querySelector("[data-testid=plugins-page]")?.dataset.server !== undefined`

    await openPluginsAt(page, `${front.url}/?theme=light#/`)
    await page.eval('window.__pageLoadedOnce = true')
    const listed = await apiStatus(page, 'GET', '/api/plugins')
    check('a server started by the shell says the page can restart it', (listed.body as { server: { restart: string } }).server.restart === 'shell', listed)

    await page.click('[data-testid="add-plugin-toggle"]')
    await page.replaceText('input[aria-label="Plugin folder path"]', folder)
    await page.click('[data-testid="add-plugin"] button[type="submit"]')
    check('the plugin whose start never ends fails and warns', (await becomes(page, 'hangs-apply', 'failed', 15000)) && (await page.count(`${row} [data-testid="plugin-hung"]`)) === 1)
    check('its row offers Restart server', (await page.count(`${row} ${RESTART}`)) === 1)
    await page.click(switchOf('hangs-apply'))
    check('the user turns it off, which does not end the hung start', (await becomes(page, 'hangs-apply', 'disabled')) && (await page.count(`${row} [data-testid="plugin-hung"]`)) === 1)
    check('the fixture started once', starts() === 1)

    const before = await serverId()
    const oldPid = front.serverPid
    await page.click(`${row} ${RESTART}`)
    await page.waitForSelector(DIALOG)
    await page.click('[data-testid="confirm-ok"]')
    check('the shell stand-in got a restart request that keeps normal mode', (await reached(() => front.restartRequests.length, 1)) && front.restartRequests[0]?.safeMode === false, front.restartRequests)
    check('the page says it is restarting', await holds(page, `document.querySelector(${JSON.stringify(RESTARTING)}) !== null`, 8000))
    await shot('restarting')
    check('and the problem banner of the dropped stream is not shown meanwhile', (await page.count('[data-testid="plugins-stream-problem"]')) === 0)
    check('the page reconnects by itself and shows a different server', await holds(page, changedFrom(before), 40000))
    check('the Restarting notice goes away', await holds(page, gone(RESTARTING), 10000))
    check('the old server process is gone', !alive(oldPid))
    check('the hung start is gone with it: no warning, and the plugin is off as the user left it', (await stateOf(page, 'hangs-apply')) === 'disabled' && (await page.count(`${row} [data-testid="plugin-hung"]`)) === 0)
    check('nothing started a second copy', starts() === 1)
    check('the page was not reloaded', await page.eval<boolean>('window.__pageLoadedOnce === true'))
    await shot('after-restart')

    await apiStatus(page, 'POST', '/api/plugins/safe-mode', { on: true })
    check('safe mode (switched on at run time) shows the banner with Restart server', (await holds(page, shown(SAFE_MODE_BANNER))) && (await page.count(`${SAFE_MODE_BANNER} ${RESTART}`)) === 1)
    const second = await serverId()
    await page.click(`${SAFE_MODE_BANNER} ${RESTART}`)
    await page.waitForSelector(DIALOG)
    await page.click('[data-testid="confirm-ok"]')
    check('the restart carries safe mode', (await reached(() => front.restartRequests.length, 2)) && front.restartRequests[1]?.safeMode === true, front.restartRequests)
    check('the new server runs in safe mode and the page shows it', (await holds(page, changedFrom(second), 40000)) && (await holds(page, shown(SAFE_MODE_BANNER))) && (await becomes(page, 'terminal', 'disabled')))
    await shot('restarted-in-safe-mode')
    await page.click('[data-testid="safe-mode-leave"]')
    check('Restart normally still works after the restart', (await holds(page, gone(SAFE_MODE_BANNER))) && (await becomes(page, 'terminal', 'active')))
  })
}
