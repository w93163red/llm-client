import { cpSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { apiStatus, becomes, fixtureDir, holds, openPlugins, rowSelector, stateOf, withOwnServer } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

const DIALOG = '[data-testid="confirm-retry"]'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withOwnServer(info, 'hung', {}, async (server) => {
    const folder = join(info.workspace, 'hangs-apply')
    rmSync(folder, { recursive: true, force: true })
    cpSync(fixtureDir(info, 'hangs-apply'), folder, { recursive: true })
    const starts = () => readFileSync(join(folder, 'starts.log'), 'utf8').trim().split('\n').length
    const row = rowSelector('hangs-apply')

    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    await page.click('[data-testid="add-plugin-toggle"]')
    await page.replaceText('input[aria-label="Plugin folder path"]', folder)
    await page.click('[data-testid="add-plugin"] button[type="submit"]')
    check('the plugin whose start never ends fails', await becomes(page, 'hangs-apply', 'failed', 15000))
    check('with apply-timeout', ((await page.text(`${row} [data-testid="plugin-error"]`)) ?? '').startsWith('apply-timeout'))
    check('and its row warns that the start never finished', ((await page.text(`${row} [data-testid="plugin-hung"]`)) ?? '').includes('never finished'))
    check('the fixture started once', starts() === 1)
    await shot('hung-warning')

    await page.click(`${row} [data-testid="plugin-retry"]`)
    await page.waitForSelector(DIALOG)
    check('Retry asks first and names the risk', ((await page.text('[data-testid="hung-warning"]')) ?? '').includes('may still hold ports or files'))
    check('the dialog offers Start anyway', ((await page.text('[data-testid="confirm-ok"]')) ?? '') === 'Start anyway')
    check('nothing was started while the dialog is open', starts() === 1)
    await shot('hung-retry-dialog')
    await page.click(`${DIALOG} button:first-of-type`)
    await page.waitFor(`document.querySelector(${JSON.stringify(DIALOG)}) === null`)
    check('Cancel starts nothing', starts() === 1)

    const direct = await apiStatus(page, 'POST', '/api/plugins/hangs-apply/retry', {})
    check('the API says the same: 409 hung-attempt', direct.status === 409 && (direct.body as { error: { code: string } }).error.code === 'hung-attempt', direct)
    check('and still nothing was started', starts() === 1)

    await page.click(`${row} [data-testid="plugin-retry"]`)
    await page.waitForSelector(DIALOG)
    await page.click('[data-testid="confirm-ok"]')
    check('Start anyway closes the dialog', await holds(page, `document.querySelector(${JSON.stringify(DIALOG)}) === null`, 20000))
    check('and a second copy was started', (await holds(page, `document.querySelector(${JSON.stringify(row)})?.dataset.state === "failed"`, 20000)) && starts() === 2)
    check('it hangs again and the row still warns', (await stateOf(page, 'hangs-apply')) === 'failed' && (await page.count(`${row} [data-testid="plugin-hung"]`)) === 1)
    await shot('after-start-anyway')
  })
}
