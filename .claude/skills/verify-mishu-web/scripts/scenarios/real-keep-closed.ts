import { directive, gate, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { withOwnServer } from '../plugins.ts'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const PANEL = '[data-testid="side-panel"]'
const SHOW_SIDEBAR = 'button[aria-label="Show sidebar"]'
const HIDE_SIDEBAR = 'button[aria-label="Hide sidebar"]'
const CLOSE_PANEL = 'button[aria-label="Close side panel"]'
const CARD = '[data-testid="artifact-card"]'
const SETTLE_MS = 700

const document_ = (surfaceId: string) => ({
  messages: [{ version: '1.0', createSurface: { surfaceId, catalogId: CATALOG, components: [{ id: 'root', component: 'Text', text: `Document ${surfaceId}` }], dataModel: {} } }],
  placement: 'panel',
})

const setVisibility = (state: 'hidden' | 'visible') => `(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${JSON.stringify(state)} })
  document.dispatchEvent(new Event('visibilitychange'))
})()`

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withOwnServer(info, 'keep-closed', {}, async (server) => {
    const base = `${server.url}/`
    const step = { page, check }
    const post = (path: string, body: unknown) => fetch(`${server.url}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const saved = async () => (await (await fetch(`${server.url}/api/layout`)).json()) as { shown?: { sidebar?: boolean; panel?: boolean } }
    const panelOpen = async () => (await page.count(PANEL)) > 0
    const sidebarClosed = async () => (await page.count(SHOW_SIDEBAR)) > 0
    const bothClosed = async () => !(await panelOpen()) && (await sidebarClosed())
    const goto = async (hash: string, ready: string) => {
      await page.eval(`location.hash = ${JSON.stringify(hash)}`)
      await page.waitForSelector(ready, 15000)
      await sleep(SETTLE_MS)
    }
    const session = (id: string) => `#/sessions/${encodeURIComponent(id)}`

    await page.goto(`${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message: directive('show_ui', document_('first')), folder: info.workspace, agent: 'fake' })
    await page.waitForSelector(CARD, 20000)
    const a = await sessionIdOf(page)
    await gate(step, 'a new artifact that arrives live opens the side panel', `document.querySelector('${PANEL}') !== null`, 15000)
    check('the sidebar starts open', !(await sidebarClosed()))
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null', 20000)

    await page.click(CLOSE_PANEL)
    await page.click(HIDE_SIDEBAR)
    await sleep(SETTLE_MS)
    check('the user closes the side panel and the sidebar', await bothClosed())
    const stored = await saved()
    check('the server keeps both choices', stored.shown?.panel === false && stored.shown.sidebar === false, stored)
    await shot('both-closed')

    await goto('#/new', '[data-testid="new-composer"], textarea[aria-label="Message"]')
    await startSessionFromWelcome({ page, message: 'second session', folder: info.workspace, agent: 'fake' })
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null', 20000)
    const b = await sessionIdOf(page)
    check('another session opens with both still closed', b !== a && (await bothClosed()))

    await goto(session(a), CARD)
    check('back on the session that holds an artifact, both stay closed', await bothClosed())
    await shot('back-on-a')
    await goto(session(b), '[data-testid="user-bubble"]')
    await goto(session(a), CARD)
    check('a second round trip between the sessions keeps both closed', await bothClosed())

    await page.eval('location.hash = "#/plugins"')
    await page.waitForSelector('[data-testid="plugins-page"]', 15000)
    await goto(session(a), CARD)
    check('after the Plugins page, both stay closed', await bothClosed())
    await page.click('[data-testid="rail-settings"]')
    await page.waitForSelector('[data-testid="settings"]')
    await page.click('[data-testid="settings"] button[aria-label="Close"]')
    await sleep(SETTLE_MS)
    check('after Settings, both stay closed', await bothClosed())

    await goto(session(b), '[data-testid="user-bubble"]')
    await post(`/sessions/${a}/prompt`, { text: directive('show_ui', document_('while-away')) })
    await sleep(2500)
    await goto(session(a), CARD)
    await gate(step, 'the artifact made while the session was away is in its transcript', `document.querySelectorAll('${CARD}').length === 2`, 15000)
    check('a session returned to with a new artifact from the cached transcript does not reopen the panel', await bothClosed())

    await page.reload()
    await page.waitForSelector(CARD, 20000)
    await sleep(SETTLE_MS)
    check('after a reload, both stay closed and the replayed artifacts did not open the panel', await bothClosed())
    await page.goto(`${base}?theme=light${session(a)}`)
    await page.waitForSelector(CARD, 20000)
    await sleep(SETTLE_MS)
    check('after loading the address again (a discarded tab, a new release), both stay closed', await bothClosed())

    await page.eval(setVisibility('hidden'))
    await sleep(500)
    await page.eval(setVisibility('visible'))
    await sleep(SETTLE_MS)
    check('a tab that was hidden and came back keeps both closed', await bothClosed())

    await post(`/sessions/${a}/prompt`, { text: directive('show_ui', document_('live-again')) })
    await gate(step, 'a new artifact that arrives live in the open session opens the side panel again', `document.querySelector('${PANEL}') !== null`, 20000)
    check('the sidebar stayed closed when only the panel opened', await sidebarClosed())
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null', 20000)
    await page.reload()
    await page.waitForSelector(CARD, 20000)
    await sleep(SETTLE_MS)
    check('a panel that was open stays open after a reload, with the sidebar still closed', (await panelOpen()) && (await sidebarClosed()))
    await shot('panel-open-after-reload')

    await page.click(SHOW_SIDEBAR)
    await sleep(SETTLE_MS)
    check('Show sidebar opens the sidebar', !(await sidebarClosed()))
    check('the server keeps the sidebar as open', (await saved()).shown?.sidebar === true)

    await page.send('Emulation.setDeviceMetricsOverride', { width: 520, height: 800, deviceScaleFactor: 1, mobile: false })
    await gate(step, 'in a narrow window the sidebar floats over the chat', 'document.querySelector("[data-sidebar-overlay]") !== null', 10000)
    await shot('narrow-overlay')
    await page.eval(`[...document.querySelectorAll('aside[aria-label="Sessions"] button')].find((button) => button.textContent.trim() === 'New session').click()`)
    await page.waitForSelector(SHOW_SIDEBAR, 10000)
    check('New session in the floating sidebar closes it', await sidebarClosed())
    check('that close did not change the choice the server keeps', (await saved()).shown?.sidebar === true)
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    await gate(step, 'back in a wide window the sidebar is open again', `document.querySelector('${SHOW_SIDEBAR}') === null`, 10000)
    await page.reload()
    await page.waitForSelector('[data-testid="new-composer"], textarea[aria-label="Message"]', 15000)
    await sleep(SETTLE_MS)
    check('and it is still open after a reload', !(await sidebarClosed()))
  })
}
