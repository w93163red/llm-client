import { addFolder, apiStatus, fixtureDir, openPlugins, rowSelector, stateOf, switchOf, waitForState, withOwnServer } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withOwnServer(info, 'restart', {}, async (server) => {
    const url = `${server.url}/?theme=light#/`
    await page.goto(url)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    await page.click(switchOf('skill-review'))
    await waitForState(page, 'skill-review', 'disabled')
    const greeter = fixtureDir(info, 'greeter')
    await addFolder(page, greeter)
    await waitForState(page, 'greeter', 'active')
    await shot('before-restart')

    await server.stop()
    await server.start()
    await page.goto(url)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    await waitForState(page, 'greeter', 'active')
    check('after a server restart skill-review is still off', (await stateOf(page, 'skill-review')) === 'disabled')
    check('the reason is the user, not the config', ((await page.text(rowSelector('skill-review'))) ?? '').includes('Turned off by you.'))
    check('the local plugin is back and running, from the same folder', (await page.text(`${rowSelector('greeter')} [data-testid="plugin-path"]`)) === greeter)
    check('agent-comms, which was never touched, is running', (await stateOf(page, 'agent-comms')) === 'active')
    check('the skill-review routes stay off', (await apiStatus(page, 'GET', '/api/skill-review/settings')).status === 404)
    await shot('after-restart')

    await page.click(switchOf('skill-review'))
    await waitForState(page, 'skill-review', 'active')
    check('turning it on again works after the restart', (await apiStatus(page, 'GET', '/api/skill-review/settings')).status === 200)
  })
}
