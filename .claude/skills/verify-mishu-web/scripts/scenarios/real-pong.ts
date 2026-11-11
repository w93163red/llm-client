import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-pong needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'pong', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"', 15000)
  check('the first message shows as a user bubble', (await page.text('[data-testid="user-bubble"]')) === 'pong')
  check('the streamed assistant text is exactly "pong"', (await page.text('[data-testid="assistant-text"]')) === 'pong')
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  check('the working row is gone when the turn ends', true)
  check('the header names the fake agent', ((await page.text('[data-testid="agent-chip"]')) ?? '').includes('Fake agent'))
  check('the new session is listed in its folder', (await page.count('[data-testid="session-row"]')) >= 1)
  const folder = info.workspace.split('/').at(-1) ?? ''
  check('the folder group is named after the typed folder', (await page.texts('[data-testid="folder-group"]')).some((text) => text.includes(folder)))
  const cwds = await page.eval<string[]>('fetch("/api/sessions").then((r) => r.json()).then((body) => body.sessions.map((s) => s.cwd))')
  check('the server created the session in the typed folder', cwds.length > 0 && cwds.every((cwd) => cwd === info.workspace), cwds)
  await shot('pong')
}
