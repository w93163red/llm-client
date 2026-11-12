import { png, solid } from '../../../../../scripts/verify/png.ts'
import { gate, mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ATTACH = '[data-testid="attach-button"]'
const READY = '[data-testid="attachment"][data-state="ready"]'
const MESSAGE = 'textarea[aria-label="Message"]'
const BLUE = () => png(8, 8, solid(9, 99, 199)).toString('base64')

export const run: Scenario = async ({ page, base, shot, check }) => {
  const step = { page, check }
  const attach = `document.querySelector(${JSON.stringify(ATTACH)})`
  const codexReason = 'Codex has not said whether it accepts images'

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-review'))
  await gate(step, 'an agent that has not reported image prompts gets a disabled attach control with a reason', `${attach}?.disabled === true && ${attach}.dataset.reason === ${JSON.stringify(codexReason)}`)
  await gate(step, 'the reason is the hover text of the control', `${attach}.parentElement.title === ${JSON.stringify(codexReason)}`)

  await page.pasteImage(MESSAGE, { type: 'image/png', base64: BLUE() })
  await gate(step, 'pasting an image there says why and attaches nothing', `document.querySelector('[data-testid="attachment-notice"]')?.textContent === ${JSON.stringify(codexReason)} && document.querySelectorAll('[data-testid="attachment"]').length === 0`)
  await shot('disabled')

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await gate(step, 'an agent that reports image prompts gets an enabled attach control', `${attach}?.disabled === false && ${attach}.dataset.reason === undefined`)
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: BLUE() })
  await gate(step, 'a pasted image is attached', `document.querySelectorAll(${JSON.stringify(READY)}).length === 1`)
  await shot('enabled')

  await page.goto(mockUrl(base, '&theme=light', '#/new'))
  await page.waitForSelector('[data-testid="new-session"]')
  await page.click('[data-testid="agent-picker"]')
  await page.click('[data-testid="agent-option-claude"]')
  await gate(step, 'the welcome screen enables attach for an agent that reports image prompts', `${attach}?.disabled === false`)
  await page.click('[data-testid="agent-picker"]')
  await page.click('[data-testid="agent-option-codex"]')
  await gate(step, 'the welcome screen disables attach with the reason once an agent without image support is picked', `${attach}?.disabled === true && ${attach}.dataset.reason === ${JSON.stringify(codexReason)}`)
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: BLUE() })
  await gate(step, 'a paste on the welcome screen says why and attaches nothing', `document.querySelector('[data-testid="attachment-notice"]')?.textContent === ${JSON.stringify(codexReason)} && document.querySelectorAll('[data-testid="attachment"]').length === 0`)
  await shot('welcome-disabled')
}
