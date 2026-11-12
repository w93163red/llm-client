import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gate, pickWelcomeAgent, sleep, MESSAGE } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { apiStatus, withShellStandIn } from '../plugins.ts'

const FOLDER = 'input[aria-label="Folder"]'
const BROWSER = '[data-testid="folder-browser"]'
const PATH = '[data-testid="folder-path"]'
const ENTRIES = '[...document.querySelectorAll("[data-testid=folder-entry]")].map((e) => e.textContent).join()'
const fieldIs = (path: string) => `document.querySelector(${JSON.stringify(FOLDER)}).value === ${JSON.stringify(path)}`
const pathIs = (path: string) => `document.querySelector(${JSON.stringify(PATH)})?.textContent === ${JSON.stringify(path)}`
const entryNamed = (name: string) => `[...document.querySelectorAll("[data-testid=folder-entry]")].find((e) => e.textContent === ${JSON.stringify(name)})`
const NO_BROWSER = `document.querySelector(${JSON.stringify(BROWSER)}) === null`

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  const home = join(info.workspace, '..', 'folder-picker-home')
  rmSync(home, { recursive: true, force: true })
  for (const dir of ['Documents', 'Projects/app', 'Projects/.git', '.ssh']) mkdirSync(join(home, dir), { recursive: true })
  writeFileSync(join(home, 'notes.txt'), 'file contents that must never be listed')
  const app = join(home, 'Projects', 'app')

  await withShellStandIn(info, 'folder-picker', 1000, async (front) => {
    await page.goto(`${front.url}/?theme=light#/new`)
    await pickWelcomeAgent(page, { agent: 'fake' })

    front.pick = () => ({ path: app })
    await page.replaceText(FOLDER, '/typed/start')
    await page.click('[data-testid="folder-browse"]')
    await gate(step, 'the shell stand-in answered the native chooser, and its folder is in the field', fieldIs(app))
    check('the page asked the shell once, passing the typed folder as the start', front.pickRequests.length === 1 && front.pickRequests[0]?.start === '/typed/start', front.pickRequests)
    check('no in-page browser opened beside the native chooser', await page.eval<boolean>(NO_BROWSER))

    front.pick = () => ({ path: null })
    await page.click('[data-testid="folder-browse"]')
    for (let waited = 0; waited < 3000 && front.pickRequests.length < 2; waited += 50) await sleep(50)
    check('a cancelled native chooser leaves the field as it was', front.pickRequests.length === 2 && (await page.eval<boolean>(fieldIs(app))) && (await page.eval<boolean>(NO_BROWSER)), front.pickRequests)

    await page.type(MESSAGE, 'first look')
    await gate(step, 'the start button is enabled for the picked folder', '!document.querySelector("[data-testid=start-button]").disabled')
    await page.click('[data-testid="start-button"]')
    await gate(step, 'sending opens the new session', 'location.hash.startsWith("#/sessions/")', 15000)
    const listed = await apiStatus(page, 'GET', '/api/sessions')
    const cwds = (listed.body as { sessions: { cwd: string }[] }).sessions.map((s) => s.cwd)
    check('the session runs in the folder the native chooser returned', cwds.length === 1 && cwds[0] === app, cwds)

    front.pick = () => 'unsupported'
    await page.goto(`${front.url}/?theme=light#/new`)
    await pickWelcomeAgent(page, { agent: 'fake' })
    await gate(step, 'the folder of the session just made is the new default, so no recent chip repeats it', `document.querySelector(${JSON.stringify(FOLDER)}).value === ${JSON.stringify(app)} && document.querySelector("[data-testid=recent-folders]") === null`)
    await page.click('[data-testid="folder-browse"]')
    await page.waitForSelector(BROWSER)
    await gate(step, 'a shell without a chooser (501) opens the in-page browser at the real home folder', pathIs(home))
    await gate(step, 'it lists folders only: no file, no hidden folder', `${ENTRIES} === "Documents,Projects"`)
    await shot('light-browser')
    await page.click('[data-testid="folder-hidden"]')
    await gate(step, 'Show hidden folders adds the dot folders, still no file', `${ENTRIES} === ".ssh,Documents,Projects"`)
    await page.click('[data-testid="folder-hidden"]')
    await page.eval(`${entryNamed('Projects')}.click()`)
    await gate(step, 'a click opens a subfolder', pathIs(join(home, 'Projects')))
    await gate(step, 'and lists its folders', `${ENTRIES} === "app"`)
    await page.click('[data-testid="folder-up"]')
    await gate(step, 'Up returns to the home folder', pathIs(home))
    await page.eval(`${entryNamed('Projects')}.click()`)
    await gate(step, 'back in Projects', pathIs(join(home, 'Projects')))
    await page.eval(`${entryNamed('app')}.click()`)
    await gate(step, 'an empty folder says so', `${pathIs(app)} && document.querySelector("[data-testid=folder-list]").textContent.includes("No folders in here.")`)
    await page.click('[data-testid="folder-choose"]')
    await gate(step, 'Choose this folder fills the field with the listed path', `${NO_BROWSER} && ${fieldIs(app)}`)

    await page.replaceText(FOLDER, '/typed/by/hand')
    await page.click('[data-testid="folder-browse"]')
    await page.waitForSelector(BROWSER)
    await page.click('[data-testid="folder-cancel"]')
    await gate(step, 'Cancel in the in-page browser leaves the typed path', `${NO_BROWSER} && ${fieldIs('/typed/by/hand')}`)

    const outside = await apiStatus(page, 'GET', `/api/folders?path=${encodeURIComponent(join(home, 'notes.txt'))}`)
    check('a file path is refused as not a folder, and its contents are not in the answer', outside.status === 404 && !JSON.stringify(outside.body).includes('file contents'), outside)

    front.pick = undefined
    const asked = front.pickRequests.length
    await page.goto(`${front.url}/?theme=dark#/new`)
    await pickWelcomeAgent(page, { agent: 'fake' })
    await page.click('[data-testid="folder-browse"]')
    await page.waitForSelector(BROWSER)
    await gate(step, 'a plain browser, where the route is not answered at all, opens the in-page browser too', pathIs(home))
    await shot('dark-browser')
    check('the stand-in answered no native chooser request this time', front.pickRequests.length === asked, front.pickRequests)
  }, { HOME: home })
}
