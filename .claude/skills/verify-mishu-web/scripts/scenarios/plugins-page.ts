import { addFolder, becomes, holds, rowSelector, stateOf, switchOf, waitForNoRow, waitForState } from '../plugins.ts'
import { inBothThemes, mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.waitForSelector('[data-testid="rail-plugins"]')
  await page.click('[data-testid="rail-plugins"]')
  check('the rail Plugins button opens the page at #/plugins', (await holds(page, 'document.querySelector("[data-testid=plugins-page]") !== null')) && (await page.eval<string>('location.hash')) === '#/plugins')
  await page.waitFor('document.querySelectorAll("[data-testid=plugin-row]").length > 0')
  check('the rail marks Plugins as the current page', (await page.eval<string | null>('document.querySelector("[data-testid=rail-plugins]").getAttribute("aria-current")')) === 'page')
  const names = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=plugin-row]")].map((row) => row.dataset.plugin)')
  check('the page lists the four built-in plugins', names.join() === 'acp-runtime,agent-comms,skill-review,terminal', names)
  check('acp-runtime carries the Core tag', (await page.text(`${rowSelector('acp-runtime')} [data-testid="plugin-core"]`)) === 'Core')
  check('the core plugin switch cannot be used', await page.eval<boolean>(`document.querySelector(${JSON.stringify(switchOf('acp-runtime'))}).disabled`))
  check('agent-comms lists what it needs', ((await page.text(rowSelector('agent-comms'))) ?? '').includes('Needs sessionsagentsmcpServers'))
  await inBothThemes({ page, shot }, 'plugins-list')

  await page.click(switchOf('agent-comms'))
  check('turning agent-comms off shows it Disabled', await becomes(page, 'agent-comms', 'disabled'))
  check('with the reason', ((await page.text(rowSelector('agent-comms'))) ?? '').includes('Turned off by you.'))
  await page.click(switchOf('agent-comms'))
  await waitForState(page, 'agent-comms', 'active')
  check('turning it on again shows it Running', (await stateOf(page, 'agent-comms')) === 'active')

  await addFolder(page, '/work/broken-demo')
  await waitForState(page, 'broken-demo', 'failed')
  check('a plugin that fails at start shows its error', (await page.text(`${rowSelector('broken-demo')} [data-testid="plugin-error"]`)) === 'apply-failed config missing')
  check('and a Retry button', (await page.count(`${rowSelector('broken-demo')} [data-testid="plugin-retry"]`)) === 1)
  await shot('failed-plugin')

  await page.click(`${rowSelector('broken-demo')} [data-testid="plugin-uninstall"]`)
  await page.waitForSelector('[data-testid="confirm-remove"]')
  check('uninstall asks first and says the folder stays', ((await page.text('[data-testid="confirm-remove"]')) ?? '').includes('The folder itself is not deleted.'))
  await shot('uninstall-confirm')
  await page.click('[data-testid="confirm-ok"]')
  await waitForNoRow(page, 'broken-demo')
  check('uninstall removes the row', (await stateOf(page, 'broken-demo')) === null)
}
