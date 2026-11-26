import { awaitIdle, gate, inBothThemes, sendInComposer, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'
import { ADDED_HEADING, DOC, EDITED_HEADING, TARGET_HEADING, FILE, HEADING, PAGE, PANEL, SCRIPT_LINE, TAB, writeFixture } from '../markdown-preview.ts'

const NARROW = [{ width: 716, sidebar: true }, { width: 600, sidebar: false }] as const
const WIDE = { width: 1440, height: 900 }

const q = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`
const heading = (level: number): string => `${q(`${DOC} h${String(level)}`)}?.textContent`
const selected = `${q(FILE)}?.value`

async function openTab(page: ScenarioContext['page'], id: string): Promise<void> {
  await page.click(`[data-testid="panel-tab-${id}"]`)
  await page.waitFor(`${q(`[data-testid="panel-tab-${id}"]`)}?.getAttribute("aria-selected") === "true"`)
}

async function wheel(page: ScenarioContext['page'], deltaY: number): Promise<void> {
  const at = await page.eval<{ x: number; y: number }>(`(() => { const r = ${q(PAGE)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY })
  await sleep(500)
}

const scrollTop = (page: ScenarioContext['page']): Promise<number> => page.eval<number>(`${q(PAGE)}.scrollTop`)

async function startSession(context: ScenarioContext, folder: string, message: string): Promise<string> {
  const { page, base } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message, folder, agent: 'fake' })
  await page.waitFor(`document.querySelector("[data-testid=assistant-text]")?.textContent === ${JSON.stringify(`echo: ${message}`)}`, 15000)
  await awaitIdle(page, 15000)
  return sessionIdOf(page)
}

export const run: Scenario = async (context) => {
  const { page, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-markdown-preview needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const step = { page, check }
  const fixture = writeFixture(info.scratch)

  await startSession(context, fixture.folder, 'hello markdown')
  await page.eval('window.__markdownKept = true')
  await openTab(page, 'markdown')
  await gate(step, 'the Markdown tab opens its panel on the newest file, README.md', `${q(PANEL)} !== null && ${selected} === "README.md" && ${heading(1)} === ${JSON.stringify(HEADING)}`, 15000)

  const options = await page.eval<string[]>(`[...${q(FILE)}.options].map((option) => option.value)`)
  check('the select lists README.md and docs/next.md', options.includes('README.md') && options.includes('docs/next.md'), options)
  check('the select does not list the file .gitignore names', !options.includes('ignored.md'), options)
  check('the document shows its h2', (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${DOC} h2`)})].map((h) => h.textContent)`)).includes('Results'))
  check('the table cell is rendered', (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${DOC} td`)})].map((c) => c.textContent)`)).includes('0.91'))
  check('the code block text is shown', ((await page.text(`${DOC} pre code`)) ?? '').includes('return run.hits / run.total'))
  await gate(step, 'the math is rendered by KaTeX, inline and display', `document.querySelectorAll(${JSON.stringify(`${DOC} .katex`)}).length >= 2 && document.querySelector(${JSON.stringify(`${DOC} .katex-display`)}) !== null`, 10000)
  await gate(step, 'the relative image loads from the session folder', `(() => { const img = document.querySelector(${JSON.stringify(`${DOC} img`)}); return img !== null && img.complete && img.naturalWidth === 240 && img.src.includes("/media?path=") })()`, 10000)
  const raw = await page.eval<{ asText: boolean; elements: number; ran: boolean }>(`({ asText: ${q(DOC)}.textContent.includes(${JSON.stringify(SCRIPT_LINE)}), elements: ${q(DOC)}.querySelectorAll("script").length, ran: window.__markdownPwned !== undefined })`)
  check('raw HTML shows as text and no script element exists or ran', raw.asText && raw.elements === 0 && !raw.ran, raw)
  check('the web link opens in a new browser tab', (await page.eval<string>(`${q(`${DOC} a[href^="https://"]`)}?.getAttribute("target") ?? ""`)) === '_blank')
  await inBothThemes(context, 'document')

  await wheel(page, 700)
  const before = await scrollTop(page)
  check('the page scrolls with the wheel', before > 300, before)
  await page.eval('window.__markdownKept = true')
  const editedScript = `sed -i.bak 's/^# ${HEADING}/# ${EDITED_HEADING}/' ${JSON.stringify(fixture.readme)} && printf '\\n## ${ADDED_HEADING}\\n\\nThis section arrived while the tab was open.\\n' >> ${JSON.stringify(fixture.readme)}`
  await sendInComposer(page, `run-shell ${editedScript}`)
  await gate(step, 'within seconds the open document shows the edited heading', `${heading(1)} === ${JSON.stringify(EDITED_HEADING)}`, 8000)
  await gate(step, 'and the section that was appended', `[...document.querySelectorAll(${JSON.stringify(`${DOC} h2`)})].some((h) => h.textContent === ${JSON.stringify(ADDED_HEADING)})`, 4000)
  check('the page was not reloaded', await page.eval<boolean>('window.__markdownKept === true'))
  const after = await scrollTop(page)
  check('the scroll position is unchanged by the update', after === before, { before, after })
  await awaitIdle(page, 15000)
  await page.eval(`${q(PAGE)}.scrollTop = 0`)
  await inBothThemes(context, 'after-update')

  await page.eval(`${q(PAGE)}.scrollTop = 0`)
  await page.click(`${DOC} a[data-md-path="docs/next.md"]`)
  await gate(step, 'the relative link opens docs/next.md in the tab', `${selected} === "docs/next.md" && ${heading(1)} === "Next page"`, 8000)
  await page.click(`${DOC} a[data-md-path="README.md"]`)
  await gate(step, 'its link back opens README.md again, with the edit', `${selected} === "README.md" && ${heading(1)} === ${JSON.stringify(EDITED_HEADING)}`, 8000)

  await page.eval(`${q(PAGE)}.scrollTop = 0`)
  const hashBefore = await page.eval<string>('location.hash')
  const topBefore = await scrollTop(page)
  await page.click(`${DOC} a[href="#section-12"]`)
  await gate(step, 'an #anchor link scrolls the page to its heading', `${q(PAGE)}.scrollTop > ${String(topBefore + 500)} && Math.abs([...document.querySelectorAll(${JSON.stringify(`${DOC} h2`)})].find((h) => h.textContent === ${JSON.stringify(TARGET_HEADING)}).getBoundingClientRect().top - ${q(PAGE)}.getBoundingClientRect().top) < 60`, 4000)
  check('and leaves the address of the app alone', (await page.eval<string>('location.hash')) === hashBefore, { hashBefore, now: await page.eval<string>('location.hash') })

  for (const { width, sidebar } of NARROW) {
    const name = `${String(width)}px${sidebar ? '' : ' with the sidebar hidden'}`
    if (!sidebar) await page.click('button[aria-label="Hide sidebar"]')
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(600)
    const layout = await page.eval<{ page: number; client: number; panel: number; panelClient: number; tables: { scroll: number; client: number }[]; width: number }>(`({
      page: document.scrollingElement.scrollWidth,
      client: document.scrollingElement.clientWidth,
      panel: ${q(PAGE)}.scrollWidth,
      panelClient: ${q(PAGE)}.clientWidth,
      tables: [...document.querySelectorAll(${JSON.stringify(`${DOC} table`)})].map((t) => ({ scroll: t.scrollWidth, client: t.clientWidth })),
      width: innerWidth,
    })`)
    check(`at ${name} the window has no horizontal overflow`, layout.page <= layout.client && layout.width === width, layout)
    check(`at ${name} the Markdown page has none either`, layout.panel <= layout.panelClient, layout)
    check(`at ${name} the wide table scrolls inside the document`, layout.tables.some((t) => t.scroll > t.client), layout)
    await page.eval(`${q(PAGE)}.scrollTop += [...document.querySelectorAll(${JSON.stringify(`${DOC} table`)})].at(-1).getBoundingClientRect().top - ${q(PAGE)}.getBoundingClientRect().top - 120`)
    await inBothThemes(context, `narrow-${String(width)}`)
    if (!sidebar) await page.click('button[aria-label="Show sidebar"]')
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(400)
  await shot('shell-minimum-600-sidebar-open')
  await page.send('Emulation.setDeviceMetricsOverride', { ...WIDE, deviceScaleFactor: 1, mobile: false })

  await openTab(page, 'pdf')
  await gate(step, 'the PDF tab is showing instead of the Markdown tab', `${q(PANEL)} === null`, 4000)
  await sendInComposer(page, 'see `docs/next.md`')
  await gate(step, 'the echoed path is a button in the transcript', 'document.querySelector("[data-testid=assistant-text] code.md-file[data-md]") !== null', 15000)
  await page.click('[data-testid="assistant-text"] code.md-file[data-md="docs/next.md"]')
  await gate(step, 'clicking the path opens the Markdown tab on that file', `${q(TAB)}.getAttribute("aria-selected") === "true" && ${selected} === "docs/next.md" && ${heading(1)} === "Next page"`, 8000)
  await awaitIdle(page, 15000)

  await openTab(page, 'pdf')
  const written = `${fixture.folder}/docs/written.md`
  await sendInComposer(page, `writeskill ${written}`)
  await gate(step, 'a Write tool row of a .md file has an Open in the Markdown tab button', `document.querySelector(${JSON.stringify(`[data-testid="tool-row"] button[aria-label="Open ${written} in the Markdown tab"]`)}) !== null`, 15000)
  await page.click(`[data-testid="tool-row"] button[aria-label="Open ${written} in the Markdown tab"]`)
  await gate(step, 'the Write row button opens the Markdown tab on the written file', `${q(TAB)}.getAttribute("aria-selected") === "true" && ${q(DOC)}?.textContent.includes("body") && ${q(DOC)}.textContent.includes("written-by-fake")`, 8000)
  await awaitIdle(page, 15000)

  await openTab(page, 'pdf')
  await sendInComposer(page, `run-shell cat ${fixture.readme}`)
  await gate(step, 'a command row that names a .md file has an Open button too', `document.querySelector(${JSON.stringify(`[data-testid="tool-row"] button[aria-label="Open ${fixture.readme} in the Markdown tab"]`)}) !== null`, 15000)
  await page.click(`[data-testid="tool-row"] button[aria-label="Open ${fixture.readme} in the Markdown tab"]`)
  await gate(step, 'the command row button opens that README by its absolute path', `${q(TAB)}.getAttribute("aria-selected") === "true" && ${heading(1)} === ${JSON.stringify(EDITED_HEADING)}`, 8000)
  await gate(step, 'the select names that file by its path inside the session folder', `${selected} === "README.md"`, 8000)
  await gate(step, 'the images of a document opened by an absolute path still load', `(() => { const img = document.querySelector(${JSON.stringify(`${DOC} img`)}); return img !== null && img.complete && img.naturalWidth === 240 })()`, 8000)
  await page.click(`${DOC} a[data-md-path]`)
  await gate(step, 'and its relative links still open', `${q(DOC)}?.textContent.includes("This is the second document")`, 8000)
  await awaitIdle(page, 15000)

  await startSession(context, fixture.empty, 'hello empty folder')
  await openTab(page, 'markdown')
  await gate(step, 'a folder with no Markdown file shows the empty state', `${q('[data-testid="markdown-empty"]')} !== null && ${q('[data-testid="markdown-empty"]')}.textContent.includes("No Markdown file in this folder yet") && ${q(FILE)} === null`, 8000)
  await inBothThemes(context, 'empty')
}
