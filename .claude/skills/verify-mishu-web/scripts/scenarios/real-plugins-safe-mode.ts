import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { becomes, holds, openPlugins, stateOf, withOwnServer } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

const NOTICE = '[data-testid="safe-mode-banner"]'
const OFFER = '[data-testid="crash-loop-banner"]'
const gone = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) === null`

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  await withOwnServer(info, 'safe-flag', { env: { MISHU_SAFE_MODE: '1' } }, async (server) => {
    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    check('started with MISHU_SAFE_MODE=1 the page shows the banner', await holds(page, `document.querySelector(${JSON.stringify(NOTICE)}) !== null`))
    check('and only the core plugin runs', (await becomes(page, 'agent-comms', 'disabled')) && (await stateOf(page, 'acp-runtime')) === 'active' && (await stateOf(page, 'terminal')) === 'disabled' && (await stateOf(page, 'skill-review')) === 'disabled')
    check('the page says it is safe mode and that saved choices are unchanged', ((await page.text(NOTICE)) ?? '').includes('Only core plugins are running and your saved choices are unchanged.'))
    await shot('safe-mode-from-env')
    await page.click('[data-testid="safe-mode-leave"]')
    check('Restart normally removes the banner', await holds(page, gone(NOTICE)))
    check('and starts every plugin', (await becomes(page, 'agent-comms', 'active')) && (await stateOf(page, 'terminal')) === 'active' && (await stateOf(page, 'skill-review')) === 'active')
  })

  const crashed = (dataDir: string) => {
    const now = Date.now()
    writeFileSync(join(dataDir, 'boots.json'), JSON.stringify([240_000, 120_000, 60_000].map((ago) => ({ startedAt: now - ago }))))
  }
  await withOwnServer(info, 'safe-loop', { seed: crashed }, async (server) => {
    await page.goto(`${server.url}/?theme=light#/`)
    await page.waitForSelector('[data-testid="rail-plugins"]')
    await openPlugins(page)
    check('after three boots that never closed the page offers safe mode', (await holds(page, `document.querySelector(${JSON.stringify(OFFER)}) !== null`)) && ((await page.text(OFFER)) ?? '').includes('stopped without closing 3 times in the last 5 minutes'))
    check('the offer changes nothing by itself: every plugin runs', (await stateOf(page, 'terminal')) === 'active' && (await stateOf(page, 'agent-comms')) === 'active')
    await shot('crash-loop-offer')
    await page.click('[data-testid="safe-mode-enter"]')
    check('Start in safe mode shows the banner', await holds(page, `document.querySelector(${JSON.stringify(NOTICE)}) !== null`))
    check('and stops the non-core plugins and swaps the offer for the banner', (await page.count(OFFER)) === 0 && (await stateOf(page, 'acp-runtime')) === 'active')
    await shot('safe-mode-from-offer')
    await page.click('[data-testid="safe-mode-leave"]')
    check('Restart normally brings them back', (await becomes(page, 'terminal', 'active')) && (await holds(page, gone(NOTICE))))
  })
}
