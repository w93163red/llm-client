import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-tracing'))
  await page.waitForSelector('[data-testid="approval-card"]')
  const card = (await page.text('[data-testid="approval-card"]')) ?? ''
  check('card replaces the composer', (await page.count('[data-testid="composer"]')) === 0)
  check('card shows the edit and its diff', card.includes('Edit packages/client/test/retry.test.ts') && card.includes('await vi.runAllTimersAsync();'), card)
  check('Stop, Reject, Allow once and Always allow are offered', JSON.stringify(await page.texts('[data-testid="approval-card"] button')) === JSON.stringify(['Stop', 'Reject', 'Allow once', 'Always allow']))
  check('the session needs you in the Active list', (await page.texts('[data-testid="active-row"][data-group="needs-you"]')).length === 1)
  await shot('before-allow-once')

  await page.click('[data-testid="permission-allow_once"]')
  await page.waitFor('document.querySelector("[data-testid=approval-card]") === null')
  await page.waitForSelector('[data-testid="composer"]')
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.includes("Applied the edit"))', 15000)
  check('the card is gone and the composer is back', (await page.count('[data-testid="approval-card"]')) === 0 && (await page.count('[data-testid="composer"]')) === 1)
  check('the agent continued after the answer', (await page.texts('[data-testid="assistant-text"]')).some((t) => t.includes('Applied the edit')))
  await page.waitFor('document.querySelectorAll("[data-testid=active-row][data-group=needs-you]").length === 0')
  check('the session left the needs-you group', true)
  await shot('after-allow-once')
}
