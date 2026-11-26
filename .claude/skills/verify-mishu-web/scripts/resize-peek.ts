import { writePaper } from '../../verify-mishu-latex/scripts/paper.ts'
import type { PaperFacts } from '../../verify-mishu-latex/scripts/paper.ts'
import { openHome } from './resize-panes.ts'
import type { Env, Rig } from './resize-panes.ts'
import { gate } from './scenario.ts'

const TAB = (id: string) => `[data-testid="panel-tab-${id}"]`
const STATUS = '[data-testid="latex-status"]'
const PDF_CANVAS = '[data-testid="pdf-panel"] .page canvas'
const PEEK_HANDLE = '[data-testid="source-peek"] [data-resize-id="peek"]'

/** Writes the LaTeX fixture the source peek needs into the folder the real session runs in. */
export const writePeekPaper = (rig: Rig): PaperFacts => writePaper(rig.ctx.run.workspace)

/** The peek opens from a double click on the built PDF: build, Show PDF, a double click on a heading, Show. */
export function peekEnv(rig: Rig, paper: PaperFacts): Env {
  const { page, check } = rig.ctx
  const step = { page, check }
  return {
    open: async () => {
      await openHome(rig)
      if ((await page.count(PEEK_HANDLE)) > 0) return
      await page.waitForSelector(TAB('latex'), 15000)
      await page.click(TAB('latex'))
      await page.waitFor(`document.querySelector(${JSON.stringify(TAB('latex'))})?.getAttribute("aria-selected") === "true"`)
      await gate(step, 'the LaTeX tab finds the fixture paper', 'document.querySelector("[data-testid=latex-root-name]")?.textContent === "main.tex"', 15000)
      const built = await page.eval<boolean>(`['failed', 'ok'].includes(document.querySelector(${JSON.stringify(STATUS)})?.dataset.state)`)
      if (!built) {
        await page.click('[data-testid="latex-build"]')
        await gate(step, 'latexmk builds the fixture paper', `['failed', 'ok'].includes(document.querySelector(${JSON.stringify(STATUS)})?.dataset.state)`, 120_000)
      }
      await page.click('[data-testid="latex-show-pdf"]')
      await gate(step, 'the built PDF is drawn in the PDF tab', `document.querySelector(${JSON.stringify(PDF_CANVAS)}) !== null && document.querySelectorAll(".textLayer span").length > 10`, 30000)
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
      await gate(step, `a double click on the heading names main.tex:${String(paper.introLine)}`, 'document.querySelector("[data-testid=synctex-reference]") !== null', 10000)
      await page.click('[data-testid="synctex-show"]')
      await page.waitForSelector(PEEK_HANDLE, 10000)
      await gate(step, 'the source lines of the peek have loaded', 'document.querySelector("[data-testid=source-peek] [data-line]") !== null', 10000)
    },
    leave: async () => { await openHome(rig) },
  }
}
