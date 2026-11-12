import { becomes, gone, holds, openPlugins, rowSelector, SAFE_MODE_BANNER, shown, stateOf } from '../plugins.ts'
import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const DIALOG = '[data-testid="confirm-restart"]'
const RESTART = '[data-testid="restart-server"]'
const serverId = (page: Parameters<Scenario>[0]['page']) => page.eval<string | null>('document.querySelector("[data-testid=plugins-page]")?.dataset.server ?? null')

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light&hangs=hangs-demo', '#/plugins'))
  await page.waitForSelector('[data-testid="add-plugin-toggle"]')
  await page.click('[data-testid="add-plugin-toggle"]')
  await page.replaceText('input[aria-label="Plugin folder path"]', '/work/hangs-demo')
  await page.click('[data-testid="add-plugin"] button[type="submit"]')
  check('a plugin whose start hangs fails', await becomes(page, 'hangs-demo', 'failed'))
  const row = rowSelector('hangs-demo')
  check('its row offers Restart server next to the warning', (await page.count(`${row} [data-testid="plugin-hung"] ${RESTART}`)) === 1)
  check('a plugin without a hung start has no such button', (await page.count(`${rowSelector('terminal')} ${RESTART}`)) === 0)
  const before = await serverId(page)

  await page.click(`${row} ${RESTART}`)
  await page.waitForSelector(DIALOG)
  check('the button asks first and says a plugin lets go of its ports', ((await page.text(DIALOG)) ?? '').includes('lets go of it'))
  await shot('restart-confirm')
  await page.click(`${DIALOG} button:first-of-type`)
  await page.waitFor(gone(DIALOG))
  check('Cancel restarts nothing', (await serverId(page)) === before)

  await page.click(`${row} ${RESTART}`)
  await page.waitForSelector(DIALOG)
  await page.click('[data-testid="confirm-ok"]')
  check('confirming restarts: the page now shows a different server', await holds(page, `document.querySelector("[data-testid=plugins-page]")?.dataset.server !== ${JSON.stringify(before)}`))
  check('and the Restarting notice is gone again', await holds(page, gone('[data-testid="restarting"]')))
  check('the plugin was started afresh', (await stateOf(page, 'hangs-demo')) === 'failed' && (await page.count(`${row} [data-testid="plugin-hung"]`)) === 1)
  await shot('after-restart')

  await page.goto(mockUrl(base, '&theme=light&safeMode=1&startCrashes=3', '#/plugins'))
  await page.waitForSelector('[data-testid="rail-plugins"]')
  await openPlugins(page)
  check('after start crashes the banner says why the desktop app chose safe mode', (await holds(page, shown(SAFE_MODE_BANNER))) && ((await page.text('[data-testid="start-crashes"]')) ?? '').includes('stopped 3 times while it was starting'))
  const first = await serverId(page)
  await page.click(`${SAFE_MODE_BANNER} ${RESTART}`)
  await page.waitForSelector(DIALOG)
  check('in safe mode the dialog says the server restarts in safe mode', ((await page.text(DIALOG)) ?? '').includes('restarts in safe mode'))
  await shot('restart-in-safe-mode')
  await page.click('[data-testid="confirm-ok"]')
  check('the server restarts and the page stays in safe mode', (await holds(page, `document.querySelector("[data-testid=plugins-page]")?.dataset.server !== ${JSON.stringify(first)}`)) && (await page.count(SAFE_MODE_BANNER)) === 1 && (await becomes(page, 'agent-comms', 'disabled')))

  await page.goto(mockUrl(base, '&theme=light&safeMode=1&restart=manual', '#/plugins'))
  await page.waitForSelector('[data-testid="rail-plugins"]')
  await openPlugins(page)
  check('in a plain browser session there is no Restart button', (await holds(page, shown(SAFE_MODE_BANNER))) && (await page.count(RESTART)) === 0)
  const manual = (await page.text(`${SAFE_MODE_BANNER} [data-testid="restart-manual"]`)) ?? ''
  check('the page says the server must be restarted by hand and how to ask for safe mode', manual.includes('Stop the server where it runs') && manual.includes('MISHU_SAFE_MODE=1'), manual)
  await shot('restart-by-hand')
}
