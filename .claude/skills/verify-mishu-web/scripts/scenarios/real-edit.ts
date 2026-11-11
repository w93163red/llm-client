import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-edit needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'edit notes.txt please', folder: info.workspace, agent: 'fake' })
  await page.waitForSelector('[data-testid="approval-card"]', 15000)
  check('the approval card replaces the composer', (await page.count('[data-testid="composer"]')) === 0)
  check('the card names the edit', ((await page.text('[data-testid="approval-card"]')) ?? '').includes('Edit notes.txt'))
  check('the tool row is not finished yet', (await page.eval<string>('document.querySelector("[data-testid=tool-row]").dataset.status')) !== 'completed')
  await shot('before-allow-once')

  await page.click('[data-testid="permission-allow_once"]')
  await page.waitFor('document.querySelector("[data-testid=approval-card]") === null', 15000)
  await page.waitFor('document.querySelector("[data-testid=tool-row]")?.dataset.status === "completed"', 15000)
  check('the tool row finished ok', true)
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent === "Edited notes.txt")', 15000)
  check('the agent continued after the answer', true)
  check('the composer is back', (await page.count('[data-testid="composer"]')) === 1)

  await page.click('[data-testid="panel-tab-review"]')
  await page.waitForSelector('[data-testid="review-view"]')
  check('Review lists the changed file', ((await page.text('[data-testid="review-view"]')) ?? '').includes('1 file changed'))
  await shot('after-allow-once')
}
