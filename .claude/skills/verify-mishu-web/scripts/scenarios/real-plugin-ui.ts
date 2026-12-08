import { gate, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { addFolder, apiStatus, gone, openPlugins, shown, switchOf, waitForState, withOwnServer } from '../plugins.ts'
import { buildDemoWeb, chunkRequests, counters, DEMO, railEntry } from '../plugin-ui.ts'

const PAGE = '[data-testid="plugin-page"] [data-testid="vud-page"]'
const ERROR = '[data-testid="plugin-view-error"]'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  const demo = buildDemoWeb(info, 'plugin-ui')
  await withOwnServer(info, 'plugin-ui', { webDir: demo.dist }, async (server) => {
    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    check('before the plugin exists the rail has no entry of it and its chunk was not fetched', (await page.count(railEntry('demo'))) === 0 && (await chunkRequests(page, demo.chunk)) === 0)

    await openPlugins(page)
    await addFolder(page, demo.serverFolder)
    await waitForState(page, DEMO, 'active')
    await gate(step, 'the rail shows the plugin entry after the separator, with the badge the server sent', `${shown(railEntry('demo'))} && document.querySelector('${railEntry('demo')} [data-testid="rail-badge"]')?.textContent === "3"`)
    check('listing the entry does not fetch the plugin chunk', (await chunkRequests(page, demo.chunk)) === 0)
    await shot('rail-entry')

    await page.click(railEntry('demo'))
    await gate(step, 'selecting the entry mounts the plugin page in the main area', shown(PAGE), 10000)
    await gate(step, 'the page called the app API through the host', `document.querySelector('[data-testid="vud-agents"]')?.textContent.endsWith(" agents")`)
    check('the page chunk was fetched once, on demand', (await chunkRequests(page, demo.chunk)) === 1)
    check('the rail marks the entry as the current page', (await page.eval<string | null>(`document.querySelector('${railEntry('demo')}').getAttribute('aria-current')`)) === 'page')
    check('the address names the plugin page', (await page.eval<string>('location.hash')) === `#/page/${DEMO}/demo`)
    await shot('plugin-page')

    await page.click(railEntry('broken'))
    await gate(step, 'a failing view shows its own error', `${shown(ERROR)} && document.querySelector('${ERROR}').textContent.includes("The ${DEMO} view failed to load")`)
    check('the error names the cause', ((await page.text(ERROR)) ?? '').includes('the demo view is broken on purpose'))
    check('the rail and the rest of the app still work', (await page.count('[data-testid="rail-search"]')) === 1 && (await page.count(railEntry('demo'))) === 1)
    await shot('failing-view')

    await page.click(railEntry('demo'))
    await gate(step, 'another plugin page still mounts after one failed', shown(PAGE))
    const before = await counters(page)

    await apiStatus(page, 'POST', `/api/plugins/${DEMO}/disable`, {})
    await gate(step, 'disabling the plugin removes its rail entry without a reload', gone(railEntry('demo')), 10000)
    await gate(step, 'and unmounts the open page', gone('[data-testid="vud-page"]'))
    const after = await counters(page)
    check('the unmount ran the view cleanup', after.unmounts === before.unmounts + 1, { before, after })
    check('the app fell back to the chat view', (await page.count('[data-testid="plugin-page"]')) === 0 && (await page.count('[data-testid="composer"], [data-testid="new-session"]')) > 0)
    await shot('plugin-disabled')

    await apiStatus(page, 'POST', `/api/plugins/${DEMO}/enable`, {})
    await gate(step, 're-enabling the plugin brings the rail entry back', shown(railEntry('demo')), 10000)
    await gate(step, 'and mounts the page again, because the address still names it', shown(PAGE), 10000)
    check('the second mount ran the view again', (await counters(page)).mounts === before.mounts + 1)

    await startFakeSession({ page, base: `${server.url}/`, run: info, message: 'show the demo tab' })
    await page.waitForSelector('[data-testid="panel-tab-tab"]')
    await page.click('[data-testid="panel-tab-tab"]')
    await gate(step, 'the plugin panel tab mounts in the side panel with the session id', `document.querySelector('[data-testid="vud-tab"]')?.textContent === "Demo tab for " + decodeURIComponent(location.hash.slice("#/sessions/".length))`)
    await shot('panel-tab')

    const chatHash = await page.eval<string>('location.hash')
    await page.click(railEntry('demo'))
    await gate(step, 'the plugin page replaces the session', `${shown(PAGE)} && document.querySelector('[data-testid="session-title"]') === null`)
    await page.click('[data-testid="rail-chat"]')
    await gate(step, 'the rail Chat button returns to the session that was open before the page', `location.hash === ${JSON.stringify(chatHash)} && ${shown('[data-testid="session-title"]')} && ${gone('[data-testid="plugin-page"]')}`)
    await shot('rail-chat-return')

    await page.click('[data-testid="rail-settings"]')
    await gate(step, 'the Settings dialog lists the plugin page', shown('a[href="#/settings/demo"]'))
    await page.click('a[href="#/settings/demo"]')
    await gate(step, 'the plugin settings page mounts in the Settings dialog', shown('[data-testid="vud-settings"]'))
    await shot('settings-page')
    await page.pressChord('Escape', 'Escape', 27, 0)
    await gate(step, 'Escape closes the Settings dialog before the next click', gone('[data-testid="settings"]'))

    await openPlugins(page)
    await page.click(switchOf(DEMO))
    await waitForState(page, DEMO, 'disabled')
    await gate(step, 'switching it off on the Plugins page removes the rail entry and the panel tab', `${gone(railEntry('demo'))} && ${gone('[data-testid="panel-tab-tab"]')}`)
    await page.click(switchOf(DEMO))
    await waitForState(page, DEMO, 'active')
    await gate(step, 'switching it on brings the entry back', shown(railEntry('demo')))
  })
}
