import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { png, solid } from '../../../../../scripts/verify/png.ts'
import { ATTACH_INPUT, SECRET_PDF } from '../composer.ts'
import { closeSettings, gate, MESSAGE, mockUrl, pickAgentInSettings, pickWelcomeAgent, READY_COUNT } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ATTACH = '[data-testid="attach-button"]'
const BLUE = () => png(8, 8, solid(9, 99, 199)).toString('base64')
const NOTICE = 'document.querySelector("[data-testid=attachment-notice]")?.textContent'
const PDF_READY = '[data-testid="attachment"][data-kind="pdf"][data-state="ready"]'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  const attach = `document.querySelector(${JSON.stringify(ATTACH)})`
  const codexReason = 'Codex has not said whether it accepts images'
  const onlyPdf = `${READY_COUNT(1)} && document.querySelectorAll(${JSON.stringify(PDF_READY)}).length === 1`
  const refusedWithReason = `${NOTICE} === ${JSON.stringify(codexReason)} && document.querySelectorAll('[data-testid="attachment"]').length === 0`
  const fixtures = join(info.scratch, 'attach-gating-fixtures')
  mkdirSync(fixtures, { recursive: true })
  const imagePath = join(fixtures, 'blue.png')
  writeFileSync(imagePath, png(8, 8, solid(9, 99, 199)))

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-review'))
  await gate(step, 'an agent that has not reported image prompts still gets an enabled attach control, because a PDF needs no agent capability', `${attach}?.disabled === false`)
  await gate(step, 'the image reason stays on the control as data and as the second half of its hover text', `${attach}.dataset.reason === ${JSON.stringify(codexReason)} && ${attach}.parentElement.title === ${JSON.stringify(`Attach a PDF. ${codexReason}`)}`)

  await page.pasteImage(MESSAGE, { type: 'image/png', base64: BLUE() })
  await gate(step, 'pasting an image there says why and attaches nothing', refusedWithReason)
  await page.setInputFiles(ATTACH_INPUT, [imagePath])
  await gate(step, 'picking an image file through the picker is refused with the same reason', refusedWithReason)
  await shot('disabled')

  await page.setInputFiles(ATTACH_INPUT, [SECRET_PDF])
  await gate(step, 'a PDF picked for that same agent is attached and uploaded', onlyPdf)
  await gate(step, 'attaching the PDF clears the image notice', `${NOTICE} === undefined`)
  await shot('pdf-for-codex')

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await gate(step, 'an agent that reports image prompts gets an enabled attach control with no reason', `${attach}?.disabled === false && ${attach}.dataset.reason === undefined && ${attach}.parentElement.title === 'Attach images or a PDF'`)
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: BLUE() })
  await gate(step, 'a pasted image is attached', READY_COUNT(1))
  await shot('enabled')

  await page.goto(mockUrl(base, '&theme=light', '#/new'))
  await pickWelcomeAgent(page, { agent: 'claude' })
  await gate(step, 'the welcome screen enables attach for an agent that reports image prompts', `${attach}?.disabled === false && ${attach}.dataset.reason === undefined`)
  await pickAgentInSettings(page, 'codex')
  await closeSettings(page)
  await gate(step, 'the welcome screen keeps attach enabled for PDFs once an agent without image support is picked, and names the image reason', `${attach}?.disabled === false && ${attach}.dataset.reason === ${JSON.stringify(codexReason)} && ${attach}.parentElement.title === ${JSON.stringify(`Attach a PDF. ${codexReason}`)}`)
  await page.pasteImage(MESSAGE, { type: 'image/png', base64: BLUE() })
  await gate(step, 'a paste on the welcome screen says why and attaches nothing', refusedWithReason)
  await shot('welcome-disabled')
  await page.setInputFiles(ATTACH_INPUT, [SECRET_PDF])
  await gate(step, 'a PDF picked on the welcome screen with that agent is attached', onlyPdf)
  await shot('welcome-pdf')
}
