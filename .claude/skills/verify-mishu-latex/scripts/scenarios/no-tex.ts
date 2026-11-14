import { gate, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { RunInfo, Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'
import { inBothThemes } from '../../../verify-mishu-web/scripts/scenario.ts'
import { latexRun, openTab, PDF_CANVAS } from '../lib.ts'

export const skip = (info: RunInfo): string | undefined => (latexRun(info).tex === 'hidden' ? undefined : 'needs a run launched with MISHU_VERIFY_TEX=hidden')

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  const session = await startFakeSession({ page, base, run: info, message: 'hello without tex' })
  await openTab(page, 'latex')
  await gate(step, 'the LaTeX tab says no TeX distribution was found', 'document.querySelector("[data-testid=tex-missing]") !== null')
  const hint = (await page.text('[data-testid="tex-missing"]')) ?? ''
  check('the message carries the install hint for this machine', hint.includes('No TeX distribution was found on PATH') && hint.includes('brew install --cask') && hint.includes('/Library/TeX/texbin'), hint)
  check('the Build button is disabled', await page.eval<boolean>('document.querySelector("[data-testid=latex-build]").disabled'))
  check('the project is still found', (await page.text('[data-testid="latex-root-name"]')) === 'main.tex')
  const build = await fetch(`${base}api/sessions/${session.id}/latex/build`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  check('asking the server for a build answers 409', build.status === 409, build.status)
  await inBothThemes({ page, shot }, 'no-tex-latex-tab')

  await openTab(page, 'pdf')
  await gate(step, 'the PDF viewer still works and shows the PDF that was already there', `document.querySelector(${JSON.stringify(PDF_CANVAS)}) !== null && document.querySelectorAll(".textLayer span").length > 10`, 20000)
  await inBothThemes({ page, shot }, 'no-tex-pdf-tab')
}
