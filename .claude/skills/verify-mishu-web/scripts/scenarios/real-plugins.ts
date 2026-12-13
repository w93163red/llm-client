import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { addFolder, apiStatus, becomes, fixtureDir, openPlugins, rowSelector, switchOf, waitForNoRow, waitForRow, waitForState } from '../plugins.ts'
import type { Scenario } from '../scenario.ts'

interface PluginBody {
  plugins: { name: string; source: string; state: string; dependents: string[]; error?: { message: string } }[]
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-plugins needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/`)
  await page.waitForSelector('[data-testid="rail-plugins"]')
  await openPlugins(page)
  const apiState = async (name: string) => ((await apiStatus(page, 'GET', '/api/plugins')).body as PluginBody).plugins.find((p) => p.name === name)?.state

  const builtin = ((await apiStatus(page, 'GET', '/api/plugins')).body as PluginBody).plugins.filter((p) => p.source === 'builtin')
  const rows = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=plugin-row]")].map((row) => row.dataset.plugin)')
  check('the page lists every built-in plugin the server runs, in its order', rows.join() === builtin.map((p) => p.name).join(), { rows, builtin: builtin.map((p) => p.name) })
  check('and each of them is running', builtin.every((p) => p.state === 'active') && (await page.texts('[data-testid="plugin-row"] [data-testid="plugin-state"]')).join() === builtin.map(() => 'Running').join())
  check('acp-runtime is marked Core and its switch is locked', (await page.text(`${rowSelector('acp-runtime')} [data-testid="plugin-core"]`)) === 'Core' && (await page.eval<boolean>(`document.querySelector(${JSON.stringify(switchOf('acp-runtime'))}).disabled`)))
  await shot('plugins-list')

  const commsDependents = builtin.find((p) => p.name === 'agent-comms')?.dependents ?? []
  await page.click(switchOf('agent-comms'))
  if (commsDependents.length > 0) {
    await page.waitForSelector('[data-testid="confirm-disable"]')
    const named = await page.texts('[data-testid="confirm-disable"] [data-testid="dependent"]')
    check('agent-comms has dependents, so the switch asks first and lists them', named.join() === commsDependents.join(), named)
    await page.click('[data-testid="confirm-ok"]')
  }
  await waitForState(page, 'agent-comms', 'disabled')
  check('toggling agent-comms off in the UI disables it on the server', (await apiState('agent-comms')) === 'disabled')
  check('its routes are gone', (await apiStatus(page, 'GET', '/api/comms/teams')).status === 404)
  await shot('agent-comms-disabled')
  await page.click(switchOf('agent-comms'))
  await waitForState(page, 'agent-comms', 'active')
  for (const name of commsDependents) await waitForState(page, name, 'active')
  check('toggling it on again starts it', (await apiState('agent-comms')) === 'active' && (await apiStatus(page, 'GET', '/api/comms/teams')).status === 200)

  const greeter = fixtureDir(info, 'greeter')
  const consumer = fixtureDir(info, 'consumer')
  await addFolder(page, greeter)
  await waitForState(page, 'greeter', 'active')
  check('a local folder is added and runs', (await page.text(`${rowSelector('greeter')} [data-testid="plugin-path"]`)) === greeter)
  await addFolder(page, consumer)
  await waitForState(page, 'consumer', 'active')

  const refused = await apiStatus(page, 'POST', '/api/plugins/greeter/disable', {})
  check('the server answers 409 and names the dependent', refused.status === 409 && JSON.stringify((refused.body as { error: { dependents: string[] } }).error.dependents) === '["consumer"]', refused)
  await page.click(switchOf('greeter'))
  await page.waitForSelector('[data-testid="confirm-disable"]')
  const listed = await page.texts('[data-testid="confirm-disable"] [data-testid="dependent"]')
  check('the confirm dialog lists the plugin that will stop', listed.join() === 'consumer', listed)
  await shot('confirm-disable')
  await page.click('[data-testid="confirm-disable"] button:first-of-type')
  await page.waitFor('document.querySelector("[data-testid=confirm-disable]") === null')
  check('cancel leaves both running', (await apiState('greeter')) === 'active' && (await apiState('consumer')) === 'active')

  await page.click(switchOf('greeter'))
  await page.waitForSelector('[data-testid="confirm-disable"]')
  await page.click('[data-testid="confirm-ok"]')
  check('confirming disables the provider', await becomes(page, 'greeter', 'disabled'))
  check('and stops the dependent', await becomes(page, 'consumer', 'failed'))
  const reason = (await page.text(`${rowSelector('consumer')} [data-testid="plugin-error"]`)) ?? ''
  check('confirming disables the provider and fails the dependent with the reason', reason.includes('its provider greeter is disabled (user)'), reason)
  await shot('after-cascade')

  await page.click(switchOf('greeter'))
  await waitForState(page, 'greeter', 'active')
  await waitForState(page, 'consumer', 'active')
  check('enabling the provider brings the dependent back', (await apiState('consumer')) === 'active')

  const folder = join(info.workspace, 'needs-fix')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(info.workspace, { recursive: true })
  cpSync(fixtureDir(info, 'needs-fix'), folder, { recursive: true })
  await addFolder(page, folder)
  await waitForState(page, 'needs-fix', 'failed')
  check('a plugin that fails at start shows its own error', (await page.text(`${rowSelector('needs-fix')} [data-testid="plugin-error"]`)) === 'apply-failed settings file missing')
  await shot('failed-at-start')
  cpSync(join(folder, 'host.fixed.js'), join(folder, 'host.js'))
  await page.click(`${rowSelector('needs-fix')} [data-testid="plugin-retry"]`)
  check('after the file is fixed, Retry starts it', (await becomes(page, 'needs-fix', 'active')) && (await apiState('needs-fix')) === 'active')

  for (const name of ['needs-fix', 'consumer', 'greeter']) {
    await page.click(`${rowSelector(name)} [data-testid="plugin-uninstall"]`)
    await page.waitForSelector('[data-testid="confirm-remove"]')
    await page.click('[data-testid="confirm-ok"]')
    await waitForNoRow(page, name)
  }
  check('uninstall removed all three, and the folders are still there', existsSync(join(greeter, 'host.js')) && existsSync(join(consumer, 'host.js')) && existsSync(join(folder, 'host.js')))
  await waitForRow(page, 'acp-runtime')
}
