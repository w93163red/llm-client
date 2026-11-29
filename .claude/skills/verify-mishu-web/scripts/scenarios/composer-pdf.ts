import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATTACH_INPUT, gotoFresh, measureShell, PDF_CHIP, SECRET_PDF, SECRET_PDF_BYTES, snapEveryView, startFreshFakeSession } from '../composer.ts'
import { gate, mockUrl, READY_COUNT, sendInComposer } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TRAY_PDF = '[data-testid="attachment"][data-kind="pdf"]'
const SENT_CHIP = `[data-testid="user-files"] ${PDF_CHIP}`
const VIEWER_PAGE = '[data-testid="pdf-viewport"] .page[data-loaded="true"] canvas'
const SIZE_LABEL = '659 B'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  const real = info.mode !== 'mock'
  const fixtures = join(info.scratch, 'composer-pdf-fixtures')
  mkdirSync(fixtures, { recursive: true })
  const notes = join(fixtures, 'notes.txt')
  writeFileSync(notes, 'plain text is not an accepted type')
  check('the fixture PDF is the 659 byte file the agent will report', SECRET_PDF_BYTES === 659, SECRET_PDF_BYTES)

  let sessionHash: string
  if (real) {
    const session = await startFreshFakeSession({ page, base, run: info, message: 'hello' })
    sessionHash = `#/sessions/${encodeURIComponent(session.id)}`
  } else {
    sessionHash = '#/sessions/s-fix-flaky'
    await gotoFresh(page, mockUrl(base, '&theme=light', sessionHash))
    await page.waitForSelector('[data-testid="composer"]')
  }

  const shell = await measureShell(page)
  await page.setInputFiles(ATTACH_INPUT, [SECRET_PDF])
  await gate(step, 'the picked PDF is uploaded and shown in the tray as a PDF item', `${READY_COUNT(1)} && document.querySelectorAll(${JSON.stringify(TRAY_PDF)}).length === 1`)
  await gate(step, 'the tray chip shows the file name, its size and a remove button', `document.querySelector(${JSON.stringify(`${TRAY_PDF} [data-testid="attachment-name"]`)})?.textContent === 'secret.pdf' && document.querySelector(${JSON.stringify(TRAY_PDF)}).textContent.includes(${JSON.stringify(SIZE_LABEL)}) && document.querySelector(${JSON.stringify(`${TRAY_PDF} [data-testid="attachment-remove"]`)})?.getAttribute('aria-label') === 'Remove secret.pdf'`)
  await snapEveryView({ page, shot, check }, 'tray', { shell })

  await page.setInputFiles(ATTACH_INPUT, [notes])
  await gate(step, 'a file that is neither an image nor a PDF is refused with a notice naming it', 'document.querySelector("[data-testid=attachment-notice]")?.textContent?.startsWith("notes.txt is not a") && document.querySelector("[data-testid=attachment-notice]").textContent.includes("pdf")')
  check('the refused file adds nothing to the tray', (await page.count('[data-testid="attachment"]')) === 1)
  await snapEveryView({ page, shot, check }, 'refused', { shell })

  await page.click(`${TRAY_PDF} [data-testid="attachment-remove"]`)
  await gate(step, 'remove empties the tray and clears the notice', 'document.querySelector("[data-testid=attachment]") === null && document.querySelector("[data-testid=attachment-notice]") === null')
  await page.setInputFiles(ATTACH_INPUT, [SECRET_PDF])
  await gate(step, 'the same PDF can be attached again after a remove', READY_COUNT(1))

  await sendInComposer(page, 'read this pdf')
  await gate(step, 'the sent message shows a PDF chip with the file name, and the tray is empty', `document.querySelector(${JSON.stringify(SENT_CHIP)})?.textContent === 'secret.pdf' && document.querySelector('[data-testid="attachment"]') === null`)
  if (real) {
    await gate(step, 'the agent reports the exact size and sha256 of the stored PDF', `[...document.querySelectorAll('[data-testid=assistant-text]')].some((e) => new RegExp('link secret\\\\.pdf ${String(SECRET_PDF_BYTES)} bytes sha256 [0-9a-f]{64}').test(e.textContent))`, 15000)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  }
  await shot('sent')

  await page.click(`${SENT_CHIP} button`)
  await gate(step, 'clicking the chip opens Preview in PDF format', 'document.querySelector("[data-testid=panel-tab-preview]")?.getAttribute("aria-selected") === "true" && document.querySelector("[data-testid=pdf-panel]") !== null')
  await gate(step, 'the viewer names the uploaded file', 'document.querySelector("[data-testid=pdf-file]")?.selectedOptions[0]?.textContent === "secret.pdf"')
  await gate(step, 'the viewer has a rendered page of the document', `document.querySelector(${JSON.stringify(VIEWER_PAGE)})?.width > 0`, 15000)
  await gate(step, 'the viewer counts one page', 'document.querySelector("[data-testid=pdf-pages]")?.textContent === "/ 1"')
  check('the viewer reports no problem', (await page.count('[data-testid="pdf-problem"]')) === 0)
  await snapEveryView({ page, shot, check }, 'viewer', { shell, keepPanel: true })

  if (real) {
    await gotoFresh(page, `${base}?theme=light${sessionHash}`)
    await gate(step, 'after a reload the sent message still shows the PDF chip', `document.querySelector(${JSON.stringify(SENT_CHIP)})?.textContent === 'secret.pdf'`, 15000)
    await page.click(`${SENT_CHIP} button`)
    await gate(step, 'after a reload the chip still opens the document in the viewer', `document.querySelector(${JSON.stringify(VIEWER_PAGE)})?.width > 0`, 15000)
    await shot('reloaded')
  }
}
