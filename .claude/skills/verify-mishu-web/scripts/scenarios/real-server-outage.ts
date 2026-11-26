import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gate, inBothThemes, pickWelcomeAgent, sleep } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { withOwnServer } from '../plugins.ts'

const BANNER = '[data-testid="connection-banner"]'
const BROWSER = '[data-testid="folder-browser"]'
const PATH = '[data-testid="folder-path"]'
const RETRYING = 'Mishu server is not reachable. Retrying...'
const GAVE_UP = 'Mishu server is not reachable. Check that it is running, then try again.'
const text = (selector: string) => `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "")`
const entries = '[...document.querySelectorAll("[data-testid=folder-entry]")].map((entry) => entry.textContent)'
const GIVE_UP_WAIT_MS = 90_000

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  for (const dir of ['Documents', 'Projects', '.hidden-fixture']) mkdirSync(join(info.scratch, 'home', dir), { recursive: true })
  await withOwnServer(info, 'server-outage', {}, async (server) => {
    await page.goto(`${server.url}/?theme=light#/new`)
    await pickWelcomeAgent(page, { agent: 'fake' })
    await page.eval('window.__pageLoadedOnce = true')
    await page.click('[data-testid="folder-browse"]')
    await page.waitForSelector(BROWSER)
    await gate(step, 'the in-page folder browser lists the home folder', `${text(PATH)} !== "" && ${entries}.length > 0`)
    const home = await page.eval<string>(text(PATH))
    const before = await page.eval<string[]>(entries)
    check('no connection banner while the server answers', (await page.count(BANNER)) === 0)

    await server.stop()
    await page.click('[data-testid="folder-hidden"]')
    await gate(step, 'with the server down, the banner says in plain words that it is retrying', `${text(BANNER)}.includes(${JSON.stringify(RETRYING)})`)
    check('the banner is a status, with no Retry button yet', (await page.count(`${BANNER}[role="status"]`)) === 1 && (await page.count(`${BANNER} button`)) === 0)
    check('the browser text "Failed to fetch" is nowhere in the page', !(await page.eval<boolean>('document.body.innerText.includes("Failed to fetch")')))
    check('the last listing stays on screen while it retries', (await page.eval<string>(text(PATH))) === home)
    await inBothThemes({ page, shot }, 'retrying')

    await server.start()
    await gate(step, 'when the server is back, the folder list comes back by itself and the banner goes', `document.querySelector(${JSON.stringify(BANNER)}) === null && ${entries}.length > ${String(before.length)}`, 20000)
    check('the hidden folders the retried request asked for are listed', (await page.eval<string[]>(entries)).some((name) => name.startsWith('.')))
    check('the page was not reloaded', await page.eval<boolean>('window.__pageLoadedOnce === true'))
    await shot('recovered')

    await server.stop()
    await page.click('[data-testid="folder-hidden"]')
    await gate(step, 'a request that cannot be answered for about a minute gives up, and the folder browser says so', `${text(`${BROWSER} [role="alert"]`)} === ${JSON.stringify(GAVE_UP)}`, GIVE_UP_WAIT_MS)
    check('the banner is now an alert with the same message and a Retry button', (await page.eval<string>(text(BANNER))).startsWith(GAVE_UP) && (await page.count(`${BANNER}[role="alert"] button`)) === 1)
    check('"Failed to fetch" is still nowhere in the page', !(await page.eval<boolean>('document.body.innerText.includes("Failed to fetch")')))
    await inBothThemes({ page, shot }, 'gave-up')

    await page.click(`${BANNER} button`)
    await sleep(500)
    check('Retry with the server still down keeps the banner', (await page.count(`${BANNER}[role="alert"]`)) === 1)
    await server.start()
    await gate(step, 'once the server is back, the next poll of the page clears the banner without a reload', `document.querySelector(${JSON.stringify(BANNER)}) === null && window.__pageLoadedOnce === true`, 20000)
    await page.click('[data-testid="folder-hidden"]')
    await gate(step, 'and the folder browser lists folders again', `document.querySelector(${JSON.stringify(`${BROWSER} [role="alert"]`)}) === null && document.querySelector("[data-testid=folder-list]").getAttribute("aria-busy") === "false"`, 10000)
    await shot('retried')
  })
}
