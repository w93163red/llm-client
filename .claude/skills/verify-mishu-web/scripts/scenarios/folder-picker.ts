import { browseFolder, folderIs, FOLDER_INPUT, FOLDER_TRIGGER, gate, mockUrl, openFolderMenu, setFolder } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const BROWSER = '[data-testid="folder-browser"]'
const PATH = '[data-testid="folder-path"]'
const ENTRIES = '[...document.querySelectorAll("[data-testid=folder-entry]")].map((e) => e.textContent)'
const pathIs = (path: string) => `document.querySelector(${JSON.stringify(PATH)})?.textContent === ${JSON.stringify(path)}`
const entryNamed = (name: string) => `[...document.querySelectorAll("[data-testid=folder-entry]")].find((e) => e.textContent === ${JSON.stringify(name)})`

export const run: Scenario = async ({ page, base, shot, check }) => {
  const step = { page, check }
  let home = ''
  let code = ''
  for (const theme of ['light', 'dark'] as const) {
    await page.goto(mockUrl(base, `&theme=${theme}`, '#/new'))
    await page.waitForSelector('[data-testid="new-session"]')
    const label = await page.eval<string>(`document.querySelector(${JSON.stringify(FOLDER_TRIGGER)}).getAttribute("aria-label")`)
    const current = label.replace(/^Folder: /, '')
    code = current.slice(0, current.lastIndexOf('/'))
    await gate(step, `${theme}: the composer bar has a folder selector that names the folder and carries the full path as its title`, `document.querySelector(${JSON.stringify(FOLDER_TRIGGER)}).textContent === ${JSON.stringify(current.slice(current.lastIndexOf('/') + 1))} && document.querySelector(${JSON.stringify(FOLDER_TRIGGER)}).title === ${JSON.stringify(current)}`)
    await gate(step, `${theme}: there is no folder row above the composer and no floating chip`, 'document.querySelector("[data-testid=recent-folders]") === null && document.querySelector("[data-testid=folder-browse]") === null')
    await shot(`${theme}-welcome`)

    await openFolderMenu(page)
    await gate(step, `${theme}: the popover has a Folder path input, a Recent header, a Browse row`, `document.querySelector(${JSON.stringify(FOLDER_INPUT)}).labels[0].textContent.includes("Folder path") && document.querySelector("[data-testid=folder-popover]").textContent.includes("Recent") && document.querySelector("[data-testid=folder-browse]")?.textContent === "Browse…"`)
    await gate(step, `${theme}: Recent lists the folders of existing sessions, newest first, with the current one checked`, `[...document.querySelectorAll("[data-testid=recent-folder]")].map((e) => e.getAttribute("title") + ":" + e.getAttribute("aria-checked")).join() === ${JSON.stringify(`${current}:true,${code}/docs-site:false,${code}/infra:false`)}`)
    await shot(`${theme}-popover`)

    await page.click('[data-testid="folder-browse"]')
    await page.waitForSelector(BROWSER)
    home = (await page.text(PATH)) ?? ''
    check(`${theme}: with no shell the in-page browser opens at the home folder, which holds the code folder of the sessions`, home !== '' && code === `${home}/code`, { home, code })
    await gate(step, `${theme}: hidden folders are hidden by default`, `${ENTRIES}.join() === "code,Desktop,Documents,Downloads"`)
    await shot(`${theme}-browser`)

    await page.eval('document.querySelector("[data-testid=folder-choose]").focus()')
    await page.pressChord('Tab', 'Tab', 9, 0)
    await gate(step, `${theme}: Tab from the last control stays inside the browser`, `document.querySelector(${JSON.stringify(BROWSER)}).contains(document.activeElement)`)
    await page.pressChord('Tab', 'Tab', 9, 8)
    await gate(step, `${theme}: and Shift+Tab from the first control too`, `document.querySelector(${JSON.stringify(BROWSER)}).contains(document.activeElement)`)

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
  await gate(step, 'dark: Choose this folder closes the browser and sets the folder', `document.querySelector(${JSON.stringify(BROWSER)}) === null && ${folderIs(`${home}/Documents`)}`)

  await setFolder(page, '/typed/by/hand')
  await browseFolder(page)
  await page.waitForSelector(BROWSER)
  await page.click('[data-testid="folder-cancel"]')
  await gate(step, 'Cancel leaves the folder as it was', `document.querySelector(${JSON.stringify(BROWSER)}) === null && ${folderIs('/typed/by/hand')}`)
  await browseFolder(page)
  await page.waitForSelector(BROWSER)
  await page.pressChord('Escape', 'Escape', 27, 0)
  await gate(step, 'Escape closes the browser and leaves the folder as it was', `document.querySelector(${JSON.stringify(BROWSER)}) === null && ${folderIs('/typed/by/hand')}`)
  await gate(step, 'the focus returns to the folder selector', 'document.activeElement?.getAttribute("data-testid") === "folder-trigger"')

  await openFolderMenu(page)
  await page.eval(`[...document.querySelectorAll("[data-testid=recent-folder]")].find((e) => e.getAttribute("title") === ${JSON.stringify(`${code}/docs-site`)}).click()`)
  await gate(step, 'a recent folder sets the folder on one click and closes the popover', `${folderIs(`${code}/docs-site`)} && document.querySelector("[data-testid=folder-popover]") === null`)
  await setFolder(page, '/another/typed/path')
  await gate(step, 'typing replaces the picked folder', folderIs('/another/typed/path'))
  await setFolder(page, 'relative/dir')
  await gate(step, 'a path that is not absolute turns the selector to the error color of the failure line, which says why', `(() => { const line = [...document.querySelectorAll("div")].find((e) => e.children.length === 0 && e.textContent === "The folder must be an absolute path, starting with /."); return line !== undefined && getComputedStyle(document.querySelector("[data-testid=folder-trigger] span")).color === getComputedStyle(line).color })()`)
  await setFolder(page, '/another/typed/path')
  await shot('typed')
}
