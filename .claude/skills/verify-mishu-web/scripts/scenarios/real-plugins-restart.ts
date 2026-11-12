import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { VerifyServer } from '../../../../../scripts/verify/server.ts'
import { addFolder, apiStatus, fixtureDir, openPlugins, rowSelector, stateOf, switchOf, waitForState } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-plugins-restart needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const webDir = join(info.repo, 'apps/web/dist')
  if (!existsSync(join(webDir, 'index.html'))) throw new Error(`build the web app first: npm -w apps/web run build (${webDir} has no index.html)`)
  const data = join(info.workspace, '..', 'restart-data')
  rmSync(data, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  const server = new VerifyServer({
    repo: info.repo,
    dataDir: data,
    log: join(data, '..', 'restart-server.log'),
    env: { MISHU_WEB_DIR: webDir },
  })

  try {
    await server.start()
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
  } finally {
    await server.stop()
  }
}
