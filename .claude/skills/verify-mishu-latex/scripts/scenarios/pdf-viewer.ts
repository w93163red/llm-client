import { gate, sendInComposer, sleep, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'
import { buildOnce, latexRun, openTab, PDF_CANVAS } from '../lib.ts'
import { writePaper } from '../paper.ts'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const FILE = '[data-testid="pdf-file"]'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const { paper } = latexRun(info)
  const step = { page, check }
  rmSync(join(paper.dir, 'build'), { recursive: true, force: true })
  writePaper(paper.dir)
  const session = await startFakeSession({ page, base, run: info, message: 'hello viewer' })
  const built = await buildOnce(base, session.id)
  check('a PDF exists for the viewer to show', built.build.pdf?.path === 'build/main.pdf', built.build.pdf)

  await sendInComposer(page, 'The paper is in `build/main.pdf` and also at [the build](build/main.pdf).')
  await gate(step, 'the echoed message shows the path as a button', 'document.querySelector(".md-pdf") !== null')
  await openTab(page, 'latex')
  await page.click('.md-pdf')
  await gate(step, 'clicking the path in the transcript opens the PDF tab on that file', `document.querySelector(${JSON.stringify(FILE)})?.value === "build/main.pdf" && document.querySelector(${JSON.stringify(PDF_CANVAS)}) !== null`, 20000)

  await openTab(page, 'latex')
  await sendInComposer(page, `run-shell ls ${join(paper.dir, 'build', 'main.pdf')}`)
  await gate(step, 'the tool row of a command that names the PDF has an Open button', 'document.querySelector(\'[data-testid="tool-row"] button[aria-label$="in the PDF tab"]\') !== null', 15000)
  await page.click('[data-testid="tool-row"] button[aria-label$="in the PDF tab"]')
  await gate(step, 'the tool row button opens the PDF tab on the path it names', `document.querySelector("[data-testid=pdf-panel]") !== null && document.querySelector(${JSON.stringify(FILE)})?.value === ${JSON.stringify(join(paper.dir, 'build', 'main.pdf'))}`, 20000)
  await gate(step, 'the PDF renders', 'document.querySelectorAll(".textLayer span").length > 10', 15000)
  check('the file list also offers the PDFs of the folder', (await page.eval<string[]>(`[...document.querySelector(${JSON.stringify(FILE)}).options].map((option) => option.value)`)).includes('build/main.pdf'))

  const percent = () => page.eval<number>('Number(document.querySelector("[data-testid=pdf-zoom]").textContent.replace("%", ""))')
  const start = await percent()
  await page.click('button[aria-label="Zoom in"]')
  await sleep(400)
  const bigger = await percent()
  await page.click('button[aria-label="Zoom out"]')
  await page.click('button[aria-label="Zoom out"]')
  await sleep(400)
  const smaller = await percent()
  check('zoom in raises the zoom and zoom out lowers it', bigger > start && smaller < bigger, { start, bigger, smaller })
  await page.click('button[aria-label="Fit to width"]')
  await sleep(400)
  check('fit to width goes back to the width of the panel', (await percent()) === start, { start, now: await percent() })

  await page.click('button[aria-label="Next page"]')
  await gate(step, 'the next page button goes to page 2', 'document.querySelector("[data-testid=pdf-page]").value === "2"')
  await page.click('button[aria-label="Previous page"]')
  await gate(step, 'the previous page button goes back to page 1', 'document.querySelector("[data-testid=pdf-page]").value === "1"')

  await page.click('button[aria-label="Find in PDF"]')
  await page.type('[data-testid="pdf-find"] input', 'Discussion')
  await gate(step, 'searching finds the word and counts it', 'document.querySelector("[data-testid=pdf-find-count]").textContent === "1 of 1"')
  check('the match is highlighted in the page', (await page.count('.textLayer .highlight')) >= 1)
  await gate(step, 'the search scrolled to the match on page 3', 'document.querySelector("[data-testid=pdf-page]").value === "3"')
  await shot('find')
  await page.replaceText('[data-testid="pdf-find"] input', 'nonexistentword')
  await gate(step, 'a word that is not in the PDF says so', 'document.querySelector("[data-testid=pdf-find-count]").textContent === "No matches"')
  await page.click('button[aria-label="Close search"]')

  await page.click('button[aria-label="Fit to width"]')
  const word = await page.eval<{ x: number; y: number }>(`(() => {
    const span = [...document.querySelectorAll('.textLayer span')].find((element) => element.textContent.trim() === 'Discussion')
    span.scrollIntoView({ block: 'center' })
    const box = span.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })()`)
  for (const clickCount of [1, 2]) {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: word.x, y: word.y, button: 'left', clickCount })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: word.x, y: word.y, button: 'left', clickCount })
  }
  const selected = await page.eval<string>('window.getSelection().toString().trim()')
  check('text in the PDF can be selected', selected === 'Discussion', selected)
  await shot('selected')
}
