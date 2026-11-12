import { cpSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { becomes, fixtureDir, holds, openPluginsAt, rowSelector, SAFE_MODE_BANNER, shown, withOwnServer } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

const RESTART = '[data-testid="restart-server"]'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withOwnServer(info, 'manual', {}, async (server) => {
    const folder = join(info.workspace, 'hangs-apply')
    rmSync(folder, { recursive: true, force: true })
    cpSync(fixtureDir(info, 'hangs-apply'), folder, { recursive: true })
    await openPluginsAt(page, `${server.url}/?theme=light#/`)
    check('the real server started by hand reports that it restarts by hand', (await page.eval<{ server: { restart: string } }>('fetch("/api/plugins").then((r) => r.json())')).server.restart === 'manual')
    await page.click('[data-testid="add-plugin-toggle"]')
    await page.replaceText('input[aria-label="Plugin folder path"]', folder)
    await page.click('[data-testid="add-plugin"] button[type="submit"]')
    check('a plugin whose start never ends fails', await becomes(page, 'hangs-apply', 'failed', 15000))
    const row = rowSelector('hangs-apply')
    check('its row has no Restart button', (await page.count(`${row} ${RESTART}`)) === 0)
    const text = (await page.text(`${row} [data-testid="restart-manual"]`)) ?? ''
    check('it explains the restart by hand instead', text.includes('Stop the server where it runs (Ctrl+C in its terminal) and start it again'), text)
    await shot('restart-by-hand-row')
    await page.eval('fetch("/api/plugins/safe-mode", { method: "POST", headers: { "content-type": "application/json" }, body: "{\\"on\\":true}" })')
    check('the safe-mode banner explains it too', (await holds(page, shown(SAFE_MODE_BANNER))) && (await page.count(`${SAFE_MODE_BANNER} ${RESTART}`)) === 0 && (await page.count(`${SAFE_MODE_BANNER} [data-testid="restart-manual"]`)) === 1)
  })
}
