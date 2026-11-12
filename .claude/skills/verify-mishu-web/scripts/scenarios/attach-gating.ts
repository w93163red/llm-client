import { png, solid } from '../../../../../scripts/verify/png.ts'
import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ATTACH = '[data-testid="attach-button"]'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-review'))
  await page.waitFor(`document.querySelector(${JSON.stringify(ATTACH)})?.dataset.reason !== undefined`, 10000)
  const reason = await page.eval<string>(`document.querySelector(${JSON.stringify(ATTACH)}).dataset.reason`)
  check('an agent that has not reported image prompts gets a disabled attach control with a reason', reason === 'Codex has not said whether it accepts images', reason)
  check('the control is disabled', await page.eval<boolean>(`document.querySelector(${JSON.stringify(ATTACH)}).disabled`))
  check('the reason is the hover text of the control', (await page.eval<string>(`document.querySelector(${JSON.stringify(ATTACH)}).parentElement.title`)) === reason)

  await page.pasteImage('textarea[aria-label="Message"]', { type: 'image/png', base64: png(8, 8, solid(9, 99, 199)).toString('base64') })
  await page.waitForSelector('[data-testid="attachment-notice"]', 5000)
  check('pasting an image there attaches nothing and says why', (await page.text('[data-testid="attachment-notice"]')) === reason && (await page.count('[data-testid="attachment"]')) === 0)
  await shot('disabled')

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.waitFor(`document.querySelector(${JSON.stringify(ATTACH)})?.disabled === false`, 10000)
  check('an agent that reports image prompts gets an enabled attach control', true)
  await page.pasteImage('textarea[aria-label="Message"]', { type: 'image/png', base64: png(8, 8, solid(9, 99, 199)).toString('base64') })
  await page.waitForSelector('[data-testid="attachment"][data-state="ready"]', 10000)
  check('a pasted image is attached', (await page.count('[data-testid="attachment"]')) === 1)
  await shot('enabled')
}
