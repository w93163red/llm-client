import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WritingSettingsResponse } from '@mishu/protocol'
import { gate, inBothThemes, sendInComposer, sleep, startFakeSession } from '../../../verify-mishu-web/scripts/scenario.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'
import { buildOnce, latexRun, latexState, MESSAGE, openTab, until } from '../lib.ts'
import { writePaper } from '../paper.ts'

const settingsOf = async (base: string) => WritingSettingsResponse.parse(await (await fetch(`${base}api/writing/settings`)).json()).settings

async function save(base: string, patch: Record<string, unknown>): Promise<void> {
  await fetch(`${base}api/writing/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const { paper } = latexRun(info)
  const step = { page, check }
  for (const folder of ['build', 'out']) rmSync(join(paper.dir, folder), { recursive: true, force: true })
  writePaper(paper.dir)
  writeFileSync(join(paper.dir, 'main.tex'), readFileSync(join(paper.dir, 'main.tex'), 'utf8').replace(paper.errorText, paper.fixedText))
  await save(base, { engine: 'pdflatex', autoBuild: true, buildDir: 'build', synctex: true, math: true })
  const session = await startFakeSession({ page, base, run: info, message: 'hello writing page' })

  await page.click('[data-testid="rail-settings"]')
  await gate(step, 'Settings opens', 'document.querySelector("[data-testid=settings]") !== null')
  await page.click('a[href="#/settings/writing"]')
  await gate(step, 'the Writing page lists the settings', 'document.querySelector("[data-testid=writing-settings]") !== null && document.querySelector(\'[aria-label="Build folder"]\') !== null')
  const names = await page.eval<string[]>('[...document.querySelectorAll(\'[data-testid="writing-settings"] [role="switch"], [data-testid="writing-settings"] [role="radiogroup"], [data-testid="writing-settings"] input[type="text"]\')].map((element) => element.getAttribute("aria-label"))')
  check('it holds the engine, auto build, build folder, SyncTeX and math settings', ['Default LaTeX engine', 'Build when files change', 'Build folder', 'SyncTeX', 'Render math in messages'].every((name) => names.includes(name)), names)
  await inBothThemes({ page, shot }, 'writing-settings')

  await page.click('[aria-label="Render math in messages"]')
  await until(async () => !(await settingsOf(base)).math, 'the math switch to reach the server')
  await page.pressChord('Escape', 'Escape', 27, 0)
  await gate(step, 'Escape closes Settings', 'document.querySelector("[data-testid=settings]") === null')
  await sendInComposer(page, 'plain $a^2$ text')
  await gate(step, 'the echo arrives', 'document.querySelectorAll("[data-testid=assistant-text]").length >= 2 && document.querySelector("[data-testid=working-row]") === null', 15000)
  check('with the math switch off a message shows its source and draws nothing', (await page.count('[data-testid=user-bubble] .katex, [data-testid=assistant-text] .katex')) === 0)
  await save(base, { math: true })
  await page.reload()
  await page.waitForSelector(MESSAGE)
  await sendInComposer(page, 'plain again $b^2$ text')
  await gate(step, 'with the switch on again, math is drawn', 'document.querySelectorAll("[data-testid=assistant-text] .katex").length >= 1', 15000)

  await save(base, { buildDir: 'out', engine: 'xelatex' })
  await openTab(page, 'latex')
  await gate(step, 'the panel shows the new default engine', 'document.querySelector("[data-testid=latex-engine]")?.value === "xelatex"', 10000)
  const built = await buildOnce(base, session.id)
  check('the build used the folder from the settings', built.build.pdf?.path === 'out/main.pdf' && existsSync(join(paper.dir, 'out', 'main.pdf')) && !existsSync(join(paper.dir, 'build')), built.build.pdf)
  check('the build used the engine from the settings (the log says XeTeX)', readFileSync(join(paper.dir, 'out', 'main.log'), 'utf8').startsWith('This is XeTeX'))

  await save(base, { engine: 'pdflatex', buildDir: 'build', autoBuild: false })
  const runs = (await latexState(base, session.id)).build.run
  await sendInComposer(page, `run-shell echo '% touched' >> ${join(paper.dir, 'main.tex')}`)
  await sleep(3500)
  check('with auto build off, editing a .tex file starts no build', (await latexState(base, session.id)).build.run === runs)
  await save(base, { autoBuild: true })
  await page.reload()
  await page.waitForSelector(MESSAGE)
  await openTab(page, 'latex')
  await sendInComposer(page, `run-shell echo '% touched again' >> ${join(paper.dir, 'main.tex')}`)
  await until(async () => (await latexState(base, session.id)).build.run > runs, 'the automatic build after the edit', 20000)
  check('with auto build on, the same kind of edit starts one', true)
  await until(async () => (await latexState(base, session.id)).build.state !== 'building', 'that build to end', 120_000)

  await save(base, { synctex: false })
  await openTab(page, 'pdf')
  await gate(step, 'the PDF of the new build shows', 'document.querySelector(".textLayer span") !== null', 20000)
  const heading = await page.eval<{ x: number; y: number }>(`(() => {
    const span = [...document.querySelectorAll('.textLayer span')].find((element) => element.textContent.trim() === 'Introduction')
    const box = span.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })()`)
  for (const clickCount of [1, 2]) {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: heading.x, y: heading.y, button: 'left', clickCount })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: heading.x, y: heading.y, button: 'left', clickCount })
  }
  await gate(step, 'with SyncTeX off a double-click says it is switched off', 'document.querySelector("[data-testid=synctex-none]")?.textContent.includes("switched off")', 10000)
  await save(base, { engine: 'pdflatex', autoBuild: true, buildDir: 'build', synctex: true, math: true })
  check('the settings are back to their defaults at the end', JSON.stringify(await settingsOf(base)) === JSON.stringify({ engine: 'pdflatex', autoBuild: true, buildDir: 'build', synctex: true, math: true }))
}
