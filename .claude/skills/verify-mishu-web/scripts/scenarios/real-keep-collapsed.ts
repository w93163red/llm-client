import { sessionIdOf, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ROW_BUTTON = '[data-testid="tool-row"] button[aria-expanded]'
const expanded = (page: { eval: <T>(expression: string) => Promise<T> }) => page.eval<string | null>(`document.querySelector(${JSON.stringify(ROW_BUTTON)})?.getAttribute('aria-expanded') ?? null`)

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-keep-collapsed needs a real or built run: launch with MISHU_VERIFY_MODE=real')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'edit notes.txt please', folder: info.workspace, agent: 'fake' })
  await page.waitForSelector('[data-testid="approval-card"]', 15000)
  await page.click('[data-testid="permission-allow_once"]')
  await page.waitFor('document.querySelector("[data-testid=tool-row]")?.dataset.status === "completed"', 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null', 15000)
  const first = await sessionIdOf(page)
  check('a finished edit shows its diff open by default', (await expanded(page)) === 'true')
  await page.click(ROW_BUTTON)
  await page.waitFor(`document.querySelector(${JSON.stringify(ROW_BUTTON)}).getAttribute('aria-expanded') === 'false'`)
  check('the user collapses the diff', (await expanded(page)) === 'false')
  await shot('collapsed')

  await page.eval('location.hash = "#/new"')
  await page.waitForSelector('[data-testid="new-composer"], textarea[aria-label="Message"]')
  await startSessionFromWelcome({ page, message: 'second session', folder: info.workspace, agent: 'fake' })
  check('a second session is open', (await sessionIdOf(page)) !== first)
  await page.eval(`location.hash = "#/sessions/" + encodeURIComponent(${JSON.stringify(first)})`)
  await page.waitForSelector(ROW_BUTTON, 15000)
  check('the diff is still collapsed after switching to another session and back', (await expanded(page)) === 'false')
  await shot('after-session-switch')

  await page.click('[data-testid="rail-plugins"]')
  await page.waitForSelector('[data-testid="plugins-page"]')
  check('the Plugins page replaced the transcript', (await page.count('[data-testid="transcript"]')) === 0)
  await page.eval(`location.hash = "#/sessions/" + encodeURIComponent(${JSON.stringify(first)})`)
  await page.waitForSelector(ROW_BUTTON, 15000)
  check('the diff is still collapsed after opening the Plugins page and coming back', (await expanded(page)) === 'false')

  await page.click('[data-testid="rail-settings"]')
  await page.waitForSelector('[data-testid="settings"]')
  await page.click('[data-testid="settings"] button[aria-label="Close"]')
  await page.waitFor('document.querySelector("[data-testid=settings]") === null')
  check('the diff is still collapsed after opening Settings and closing it', (await expanded(page)) === 'false')
  await shot('after-settings')
}
