import { becomes, holds, openPlugins, rowSelector, stateOf, switchOf, waitForNoRow } from '../plugins.ts'
import { inBothThemes, mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const NOTICE = '[data-testid="safe-mode-banner"]'
const OFFER = '[data-testid="crash-loop-banner"]'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light&crashLoop=1', '#/'))
  await page.waitForSelector('[data-testid="rail-plugins"]')
  await openPlugins(page)
  check('after a crash loop the page offers safe mode and says how many times', (await holds(page, `document.querySelector(${JSON.stringify(OFFER)}) !== null`)) && ((await page.text(OFFER)) ?? '').includes('stopped without closing 3 times in the last 5 minutes'))
  check('and no safe-mode banner yet', (await page.count(NOTICE)) === 0)
  await shot('crash-loop-offer')

  await page.click(switchOf('terminal'))
  check('the user turns terminal off before safe mode', await becomes(page, 'terminal', 'disabled'))
  await page.click('[data-testid="safe-mode-enter"]')
  check('the banner appears and the plugins stop', (await holds(page, `document.querySelector(${JSON.stringify(NOTICE)}) !== null`)) && (await becomes(page, 'agent-comms', 'disabled')))
  check('the offer is replaced by the safe-mode banner', (await page.count(OFFER)) === 0 && ((await page.text(NOTICE)) ?? '').includes('Only core plugins are running and your saved choices are unchanged.'))
  check('the core plugin still runs and every other row says safe mode', (await stateOf(page, 'acp-runtime')) === 'active' && ((await page.text(rowSelector('agent-comms'))) ?? '').includes('Mishu is in safe mode'))
  check('terminal keeps its own reason', ((await page.text(rowSelector('terminal'))) ?? '').includes('Turned off by you.'))
  check('every switch is locked, even the one the user turned off, so nothing can be turned on by accident', await page.eval<boolean>(`[...document.querySelectorAll('[data-testid="plugin-row"] [role="switch"]')].every((el) => el.disabled)`))
  await inBothThemes({ page, shot }, 'safe-mode')

  await page.click('[data-testid="safe-mode-leave"]')
  check('Restart normally removes the banner and starts the plugins again', (await holds(page, `document.querySelector(${JSON.stringify(NOTICE)}) === null`)) && (await becomes(page, 'agent-comms', 'active')))
  check('the switches work again and the user choice is still off', !(await page.eval<boolean>(`document.querySelector(${JSON.stringify(switchOf('agent-comms'))}).disabled`)) && (await stateOf(page, 'terminal')) === 'disabled')

  await page.goto(mockUrl(base, '&theme=light&safeMode=1', '#/plugins'))
  check('a mock started in safe mode shows the banner and no offer', (await holds(page, `document.querySelector(${JSON.stringify(NOTICE)}) !== null`)) && (await page.count(OFFER)) === 0 && (await stateOf(page, 'skill-review')) === 'disabled')

  await page.goto(mockUrl(base, '&theme=light', '#/plugins'))
  await page.waitForSelector('[data-testid="add-plugin-toggle"]')
  await page.click('[data-testid="add-plugin-toggle"]')
  await page.replaceText('input[aria-label="Plugin folder path"]', '/work/hangs-demo')
  await page.click('[data-testid="add-plugin"] button[type="submit"]')
  check('a plugin whose start hangs fails', await becomes(page, 'hangs-demo', 'failed'))
  const row = rowSelector('hangs-demo')
  check('a plugin whose start hangs warns on its row', ((await page.text(`${row} [data-testid="plugin-hung"]`)) ?? '').includes('never finished'))
  await page.click(`${row} [data-testid="plugin-retry"]`)
  await page.waitForSelector('[data-testid="confirm-retry"]')
  check('Retry asks first and says a second copy would run', ((await page.text('[data-testid="hung-warning"]')) ?? '').includes('a new start runs a second copy next to it'))
  await shot('hung-retry-confirm')
  await page.click('[data-testid="confirm-retry"] button:first-of-type')
  await page.waitFor('document.querySelector("[data-testid=confirm-retry]") === null')
  check('Cancel starts nothing and keeps the warning', (await page.count(`${row} [data-testid="plugin-hung"]`)) === 1)
  await page.click(`${row} [data-testid="plugin-retry"]`)
  await page.waitForSelector('[data-testid="confirm-retry"]')
  await page.click('[data-testid="confirm-ok"]')
  await page.waitFor('document.querySelector("[data-testid=confirm-retry]") === null')
  check('Start anyway closes the dialog and the plugin is still failed', (await stateOf(page, 'hangs-demo')) === 'failed')
  await page.click(`${row} [data-testid="plugin-uninstall"]`)
  await page.waitForSelector('[data-testid="confirm-remove"]')
  await page.click('[data-testid="confirm-ok"]')
  await waitForNoRow(page, 'hangs-demo')
}
