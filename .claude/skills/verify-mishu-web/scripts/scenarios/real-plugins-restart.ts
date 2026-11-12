import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { reserveFreePort } from '../../../../../scripts/verify/ports.ts'
import { addFolder, apiStatus, fixtureDir, openPlugins, rowSelector, stateOf, switchOf, waitForState } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

// The launched server cannot be restarted from here, because `npm run dev` stops everything when its server exits.
// So this scenario runs a server of its own on a throwaway data directory, serving the built web app.
export const run: Scenario = async ({ page, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-plugins-restart needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const webDir = join(info.repo, 'apps/web/dist')
  if (!existsSync(join(webDir, 'index.html'))) throw new Error(`build the web app first: npm -w apps/web run build (${webDir} has no index.html)`)
  const data = join(info.workspace, '..', 'restart-data')
  rmSync(data, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  const port = await reserveFreePort()
  let child: ChildProcess | null = null

  const start = async () => {
    child = spawn('node', ['apps/server/src/main.ts'], {
      cwd: info.repo,
      env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_DATA_DIR: data, MISHU_PORT: String(port), MISHU_WEB_DIR: webDir },
      stdio: 'ignore',
    })
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        if ((await fetch(`http://127.0.0.1:${String(port)}/api/agents`)).ok) return
      } catch {
        await new Promise((done) => setTimeout(done, 100))
      }
    }
    throw new Error('the restart server did not answer')
  }
  const stop = async () => {
    const running = child
    child = null
    if (running === null || running.exitCode !== null) return
    const exited = new Promise<void>((done) => running.once('exit', () => { done() }))
    running.kill('SIGTERM')
    await exited
  }

  try {
    await start()
    const url = `http://127.0.0.1:${String(port)}/?theme=light#/`
    await page.goto(url)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    await page.click(switchOf('skill-review'))
    await waitForState(page, 'skill-review', 'disabled')
    const greeter = fixtureDir(info, 'greeter')
    await addFolder(page, greeter)
    await waitForState(page, 'greeter', 'active')
    await shot('before-restart')

    await stop()
    await start()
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
    await stop()
  }
}
