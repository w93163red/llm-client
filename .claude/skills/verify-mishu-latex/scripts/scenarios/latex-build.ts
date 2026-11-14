import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { gate, inBothThemes, sendInComposer, sleep, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'
import { writePaper } from '../paper.ts'
import { latexRun, latexState, openTab, pdfText, PDF_CANVAS, STATUS, until, VIEWPORT } from '../lib.ts'

const ISSUE = '[data-testid="latex-issue"]'
const MESSAGE = 'textarea[aria-label="Message"]'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const { paper } = latexRun(info)
  rmSync(join(paper.dir, 'build'), { recursive: true, force: true })
  rmSync(join(paper.dir, 'main.tex.bak'), { force: true })
  writePaper(paper.dir)
  const step = { page, check }
  const session = await startFakeSession({ page, base, run: info, message: 'hello paper' })

  await openTab(page, 'latex')
  await gate(step, 'the LaTeX tab finds the paper in the session folder', 'document.querySelector("[data-testid=latex-root-name]")?.textContent === "main.tex"')
  check('the engine is the default, pdflatex', (await page.eval<string>('document.querySelector("[data-testid=latex-engine]").value')) === 'pdflatex')
  check('nothing has been built yet', (await page.text(STATUS))?.includes('Not built yet') === true, await page.text(STATUS))
  await shot('before-build-light')

  await page.click('[data-testid="latex-build"]')
  await gate(step, 'Build runs latexmk and ends with a failed state', `document.querySelector(${JSON.stringify(STATUS)})?.dataset.state === "failed"`, 120_000)
  const errors = await page.eval<{ file: string | null; line: string | null; text: string }[]>(`[...document.querySelectorAll('${ISSUE}[data-level="error"]')].map((row) => ({ file: row.dataset.file ?? null, line: row.dataset.line ?? null, text: row.textContent }))`)
  check(`there is one error, at main.tex line ${String(paper.errorLine)}`, errors.length === 1 && errors[0]?.file === 'main.tex' && errors[0].line === String(paper.errorLine), errors)
  check('the error is the undefined control sequence', errors[0]?.text.includes('Undefined control sequence') === true, errors)
  check('the failed run stopped before bibtex, so the log still warns about the citation', (await page.texts(`${ISSUE}[data-level="warning"]`)).some((text) => text.includes('knuth84')))
  const build = await latexState(base, session.id)
  check('the PDF went into the build folder inside the project, not next to the sources', build.build.pdf?.path === 'build/main.pdf', build.build.pdf)
  check('the build folder holds the PDF and the SyncTeX file', build.build.synctex)
  await inBothThemes({ page, shot }, 'built-with-error')

  await page.click(`${ISSUE}[data-level="error"]`)
  await gate(step, 'clicking the error shows the source around its line', 'document.querySelector("[data-testid=source-peek] [data-line]") !== null')
  const marked = await page.eval<string>(`document.querySelector('[data-testid="source-peek"] [data-line="${String(paper.errorLine)}"]')?.textContent ?? ''`)
  check('the shown line is the one with the mistake', marked.includes(paper.errorText), marked)
  await page.click('[data-testid="quote-reference"]')
  await gate(step, 'Send to composer puts the reference into the composer', `document.querySelector('${MESSAGE}').value.includes(${JSON.stringify(`main.tex:${String(paper.errorLine)}`)})`)
  await shot('error-line-and-reference')
  await page.eval(`(() => { const box = document.querySelector('${MESSAGE}'); box.focus(); box.select() })()`)
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })

  await page.click('[data-testid="latex-show-pdf"]')
  await gate(step, 'Show PDF opens the built PDF in the PDF tab', `document.querySelector(${JSON.stringify(PDF_CANVAS)}) !== null && document.querySelector("[data-testid=pdf-file]")?.value === "build/main.pdf"`, 20000)
  await gate(step, 'the PDF has its text layer', `document.querySelectorAll(".textLayer span").length > 10`)
  check('the PDF text is the paper (title and body)', (await pdfText(page)).includes(paper.title))
  check('the PDF has three pages', (await page.text('[data-testid="pdf-pages"]'))?.trim() === '/ 3', await page.text('[data-testid="pdf-pages"]'))

  await page.eval('document.querySelector(".textLayer")?.scrollIntoView({ block: "start" })')
  const heading = await page.eval<{ x: number; y: number }>(`(() => {
    const span = [...document.querySelectorAll('.textLayer span')].find((element) => element.textContent.trim() === 'Introduction')
    const box = span.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })()`)
  for (const clickCount of [1, 2]) {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: heading.x, y: heading.y, button: 'left', clickCount })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: heading.x, y: heading.y, button: 'left', clickCount })
  }
  await gate(step, 'a double-click on the heading in the PDF names its source line', 'document.querySelector("[data-testid=synctex-reference]") !== null', 10000)
  check(`SyncTeX says main.tex:${String(paper.introLine)} for the Introduction heading`, (await page.text('[data-testid="synctex-reference"]')) === `main.tex:${String(paper.introLine)}`, await page.text('[data-testid="synctex-reference"]'))
  await page.click('[data-testid="synctex-quote"]')
  await gate(step, 'Send to composer from the PDF adds the new reference to the composer', `document.querySelector('${MESSAGE}').value.includes(${JSON.stringify(`main.tex:${String(paper.introLine)}`)})`)
  await shot('synctex-hit')
  await page.click('[data-testid="synctex-show"]')
  await gate(step, 'Show opens the source lines under the PDF', 'document.querySelector("[data-testid=source-peek] [data-line]") !== null')
  check('the source line shown is the section heading', (await page.eval<string>(`document.querySelector('[data-testid="source-peek"] [data-line="${String(paper.introLine)}"]')?.textContent ?? ''`)).includes('\\section{Introduction}'))
  await page.click('[aria-label="Close source"]')

  await page.eval('document.querySelector("[data-testid=pdf-page]").focus()')
  await page.replaceText('[data-testid="pdf-page"]', '2')
  await page.pressEnter()
  await gate(step, 'the page box jumps to page 2', 'document.querySelector("[data-testid=pdf-page]").value === "2"')
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 1250, y: 450, deltaX: 0, deltaY: 60 })
  await sleep(500)
  const before = await page.eval<{ top: number; page: string; text: string }>(`({ top: document.querySelector('${VIEWPORT}').scrollTop, page: document.querySelector('[data-testid=pdf-page]').value, text: '' })`)
  check('the viewer is on page 2, scrolled down a little', before.page === '2' && before.top > 0, before)
  await shot('pdf-page-2')

  const edit = `run-shell sed -i.bak 's/.undefinedmacro{oops}/${paper.fixedText}/' ${join(paper.dir, 'main.tex')}`
  await sendInComposer(page, edit)
  await until(() => readFileSync(join(paper.dir, 'main.tex'), 'utf8').includes(`mistake: ${paper.fixedText}.`), 'the fake agent edit to reach main.tex')
  check('the fake agent changed main.tex on disk', true)
  await until(async () => (await latexState(base, session.id)).build.state === 'ok', 'the automatic rebuild to succeed', 120_000)
  const rebuilt = await latexState(base, session.id)
  check('editing the .tex file started a rebuild by itself, and it succeeded', rebuilt.build.run >= 2 && rebuilt.build.issues.every((issue) => issue.level !== 'error'), { run: rebuilt.build.run, issues: rebuilt.build.issues })
  check('with the error gone latexmk went on to bibtex: no citation or reference warning is left', !rebuilt.build.issues.some((issue) => /undefined/.test(issue.message)), rebuilt.build.issues)
  await gate(step, 'the open PDF reloaded to the new build (the text now says fixed)', `[...document.querySelectorAll(".textLayer span")].map((span) => span.textContent).join(" ").includes(${JSON.stringify(`mistake: ${paper.fixedText}`)})`, 30000)
  await sleep(800)
  const after = await page.eval<{ top: number; page: string }>(`({ top: document.querySelector('${VIEWPORT}').scrollTop, page: document.querySelector('[data-testid=pdf-page]').value })`)
  check('the reload kept the page and the scroll position', after.page === before.page && Math.abs(after.top - before.top) <= 2, { before, after })
  check('the old text is gone from the PDF', !(await pdfText(page)).includes('oops'))
  await shot('pdf-after-rebuild')

  await openTab(page, 'latex')
  await gate(step, 'the LaTeX tab shows a successful build with no error rows', `document.querySelector(${JSON.stringify(STATUS)})?.dataset.state === "ok" && document.querySelectorAll('${ISSUE}[data-level="error"]').length === 0`, 10000)
  await inBothThemes({ page, shot }, 'rebuilt-ok')
}
