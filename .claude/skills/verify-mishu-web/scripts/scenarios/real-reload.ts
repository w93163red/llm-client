import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-reload needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'pong', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"', 15000)
  const hash = await page.eval<string>('location.hash')
  await shot('before-reload')

  await page.reload()
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"', 15000)
  check('the same session is still open', (await page.eval<string>('location.hash')) === hash)
  check('the user message was replayed once', (await page.count('[data-testid="user-bubble"]')) === 1 && (await page.text('[data-testid="user-bubble"]')) === 'pong')
  check('the assistant reply was replayed once, as "pong"', (await page.count('[data-testid="assistant-text"]')) === 1)
  check('the replayed session is idle with the composer', (await page.count('[data-testid="composer"]')) === 1 && (await page.count('[data-testid="working-row"]')) === 0)
  await shot('after-reload')
}
