import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-shells needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'start the watcher in the background', folder: info.workspace, agent: 'fake' })
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent === "Started a background shell")', 15000)
  await page.click('[data-testid="panel-tab-shells"]')
  await page.waitForSelector('[data-testid="shells-view"]')
  check('the Shells tab lists one shell from the real tool call', (await page.count('[data-testid="shell-row"]')) === 1, await page.count('[data-testid="shell-row"]'))
  check('the shell row shows the command', ((await page.text('[data-testid="shell-row"]')) ?? '').includes('npm run watch'))
  check('the tab chip counts the shell', (await page.text('[data-testid="panel-tab-shells"]')) === 'Shells1')
  await shot('shells')
}
