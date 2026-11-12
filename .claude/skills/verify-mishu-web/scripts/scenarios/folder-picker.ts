import { gate, mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const FOLDER = 'input[aria-label="Folder"]'
const BROWSER = '[data-testid="folder-browser"]'
const PATH = '[data-testid="folder-path"]'
const ENTRIES = '[...document.querySelectorAll("[data-testid=folder-entry]")].map((e) => e.textContent)'
const value = (selector: string) => `document.querySelector(${JSON.stringify(selector)}).value`
const pathIs = (path: string) => `document.querySelector(${JSON.stringify(PATH)})?.textContent === ${JSON.stringify(path)}`
const entryNamed = (name: string) => `[...document.querySelectorAll("[data-testid=folder-entry]")].find((e) => e.textContent === ${JSON.stringify(name)})`

export const run: Scenario = async ({ page, base, shot, check }) => {
  const step = { page, check }
  let home = ''
  let code = ''
  for (const theme of ['light', 'dark'] as const) {
    await page.goto(mockUrl(base, `&theme=${theme}`, '#/new'))
    await page.waitForSelector('[data-testid="new-session"]')
    await gate(step, `${theme}: the folder row has a Browse button next to the field`, 'document.querySelector("[data-testid=folder-browse]")?.textContent === "Browse"')
    const current = await page.eval<string>(value(FOLDER))
    code = current.slice(0, current.lastIndexOf('/'))
    await gate(step, `${theme}: recent folders list the other folders of existing sessions, newest first`, `[...document.querySelectorAll("[data-testid=recent-folder]")].map((e) => e.getAttribute("title")).join() === ${JSON.stringify(`${code}/docs-site,${code}/infra`)}`)
    await shot(`${theme}-welcome`)

    await page.click('[data-testid="folder-browse"]')
    await page.waitForSelector(BROWSER)
    home = (await page.text(PATH)) ?? ''
    check(`${theme}: with no shell the in-page browser opens at the home folder, which holds the code folder of the sessions`, home !== '' && code === `${home}/code`, { home, code })
    await gate(step, `${theme}: hidden folders are hidden by default`, `${ENTRIES}.join() === "code,Desktop,Documents,Downloads"`)
    await shot(`${theme}-browser`)

    await page.click('[data-testid="folder-hidden"]')
    await gate(step, `${theme}: Show hidden folders adds the dot folders`, `${ENTRIES}.join() === ".cache,.config,code,Desktop,Documents,Downloads"`)
    await page.click('[data-testid="folder-hidden"]')
    await gate(step, `${theme}: switching it off hides them again`, `${ENTRIES}.join() === "code,Desktop,Documents,Downloads"`)

    await page.eval(`${entryNamed('code')}.click()`)
    await gate(step, `${theme}: a click opens a subfolder`, pathIs(code))
    await page.eval(`${entryNamed('relay-sdk')}.click()`)
    await gate(step, `${theme}: and a second subfolder`, pathIs(`${code}/relay-sdk`))
    await page.click('[data-testid="folder-up"]')
    await gate(step, `${theme}: Up goes back to the parent`, pathIs(code))
    await page.click('[data-testid="folder-home"]')
    await gate(step, `${theme}: Home returns to the home folder`, pathIs(home))
  }

  await page.eval(`${entryNamed('Documents')}.click()`)
  await gate(step, 'dark: a folder with its own subfolders lists them', `${ENTRIES}.join() === "Invoices,Taxes 2025"`)
  await shot('dark-subfolder')
  await page.click('[data-testid="folder-choose"]')
  await gate(step, 'dark: Choose this folder closes the browser and puts the path in the field', `document.querySelector(${JSON.stringify(BROWSER)}) === null && ${value(FOLDER)} === ${JSON.stringify(`${home}/Documents`)}`)

  await page.replaceText(FOLDER, '/typed/by/hand')
  await page.click('[data-testid="folder-browse"]')
  await page.waitForSelector(BROWSER)
  await page.click('[data-testid="folder-cancel"]')
  await gate(step, 'Cancel leaves the field as it was', `document.querySelector(${JSON.stringify(BROWSER)}) === null && ${value(FOLDER)} === "/typed/by/hand"`)
  await page.click('[data-testid="folder-browse"]')
  await page.waitForSelector(BROWSER)
  await page.pressChord('Escape', 'Escape', 27, 0)
  await gate(step, 'Escape closes the browser and leaves the field as it was', `document.querySelector(${JSON.stringify(BROWSER)}) === null && ${value(FOLDER)} === "/typed/by/hand"`)
  await gate(step, 'the focus returns to the Browse button', 'document.activeElement?.getAttribute("data-testid") === "folder-browse"')

  await page.eval(`[...document.querySelectorAll("[data-testid=recent-folder]")].find((e) => e.getAttribute("title") === ${JSON.stringify(`${code}/docs-site`)}).click()`)
  await gate(step, 'a recent folder fills the field on one click', `${value(FOLDER)} === ${JSON.stringify(`${code}/docs-site`)}`)
  await page.replaceText(FOLDER, '/another/typed/path')
  await gate(step, 'typing replaces the picked folder', `${value(FOLDER)} === "/another/typed/path"`)
  await shot('typed')
}
