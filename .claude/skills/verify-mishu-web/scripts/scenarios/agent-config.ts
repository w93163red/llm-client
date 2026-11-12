import { chooseConfig, closeSettings, configValues, openConfigSettings, sendInComposer, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const row = (id: string) => `[data-testid="config-row-${id}"]`
const current = (id: string) => `[data-testid="config-current-${id}"]`
const SUMMARY = '[data-testid="config-settings"]'
const ERROR_ROWS = '[data-testid="error-row"]'

async function choose(page: Page, id: string, value: string, label: string): Promise<void> {
  await chooseConfig(page, id, value)
  await page.waitFor(`document.querySelector(${JSON.stringify(current(id))})?.textContent.trim() === ${JSON.stringify(label)}`, 10000)
  await closeSettings(page)
}

async function ask(page: Page, text: string): Promise<string> {
  const before = await page.count('[data-testid="assistant-text"]')
  await sendInComposer(page, text)
  await page.waitFor(`document.querySelectorAll("[data-testid=assistant-text]").length > ${String(before)} && document.querySelector("[data-testid=working-row]") === null`, 20000)
  return (await page.texts('[data-testid="assistant-text"]')).at(-1) ?? ''
}

const isOn = async (page: Page, id: string) => (await configValues(page, [id]))[0] === 'On'

async function toggle(page: Page, id: string): Promise<void> {
  await openConfigSettings(page)
  await page.click(row(id))
}

async function setRememberedChoicesToBaseline(page: Page, base: string, workspace: string): Promise<void> {
  const open = async (agent: string) => {
    await page.goto(`${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message: 'settings', folder: workspace, agent })
    await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  }
  await open('fake')
  await choose(page, 'model', 'fake-smart', 'fake-smart')
  if (await isOn(page, 'fast')) {
    await toggle(page, 'fast')
    await page.waitFor(`document.querySelector(${JSON.stringify(row('fast'))}).getAttribute('aria-checked') === 'false'`, 10000)
    await closeSettings(page)
  }
  await choose(page, 'model', 'fake-fast', 'fake-fast')
  await choose(page, 'thinking_level', 'low', 'Low')
  await choose(page, 'thinking_level', 'medium', 'Medium')
  await open('codex')
  await choose(page, 'reasoning_effort', 'low', 'Low')
  await choose(page, 'reasoning_effort', 'medium', 'Medium')
}

const labels = async (page: Page, ids: string[]) => {
  const values = await configValues(page, ids)
  await closeSettings(page)
  return values
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('agent-config needs a real-server run: launch with MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real')
  await page.goto(`${base}?theme=light#/new`)
  const codexIsFake = await page.eval<boolean>('fetch("/api/agents").then((r) => r.json()).then((b) => b.agents.find((a) => a.id === "codex")?.env?.MISHU_FAKE_PROFILE === "codex")')
  if (!codexIsFake) throw new Error('agent-config needs the fake Codex profile: launch with MISHU_DEV_FAKE_CODEX=1')

  await setRememberedChoicesToBaseline(page, base, info.workspace)

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  check('the composer shows one settings control that names the model and the effort', (await page.text(SUMMARY)) === 'fake-fast · Medium', await page.text(SUMMARY))
  check('no option control sits in the composer until the settings open', (await page.count('[data-testid^="config-row-"]')) === 0)
  const closedPlacement = await page.eval<{ control: number; send: number }>(`({
    control: document.querySelector(${JSON.stringify(SUMMARY)}).getBoundingClientRect().right,
    send: document.querySelector('[data-testid="send-button"]').getBoundingClientRect().left })`)
  check('the settings control sits next to Send, on its left', closedPlacement.control <= closedPlacement.send && closedPlacement.send - closedPlacement.control < 24, closedPlacement)
  await openConfigSettings(page)
  const shown = await page.eval<string[]>(`[...document.querySelectorAll('[data-testid^="config-row-"]')].map((e) => e.dataset.testid.slice('config-row-'.length))`)
  check('the popover holds every option the agent advertises, in its order', JSON.stringify(shown) === JSON.stringify(['model', 'thinking_level', 'fast']), shown)
  check('the effort row is found by its category although its id is not "effort"', (await page.eval<string>(`document.querySelector(${JSON.stringify(row('thinking_level'))}).dataset.category`)) === 'thought_level')
  check('the values show as the agent confirmed them', JSON.stringify(await configValues(page, ['model', 'thinking_level', 'fast'])) === JSON.stringify(['fake-fast', 'Medium', 'Off']), await configValues(page, ['model', 'thinking_level', 'fast']))
  check('a boolean option is a switch', (await page.eval<string>(`document.querySelector(${JSON.stringify(row('fast'))}).getAttribute('role')`)) === 'switch')
  await shot('settings-popover')
  await page.click(row('thinking_level'))
  await shot('effort-values')
  await page.pressChord('Escape', 'Escape', 27, 0)
  check('Escape in a list of values goes back to the options, then closes the popover', (await page.count(row('fast'))) === 1 && (await page.count('[data-testid^="config-value-"]')) === 0)
  await page.pressChord('Escape', 'Escape', 27, 0)
  await page.waitFor('document.querySelector(\'[data-testid="config-popover"]\') === null')
  check('focus is back on the settings control after Escape', await page.eval<boolean>(`document.activeElement === document.querySelector(${JSON.stringify(SUMMARY)})`))

  await choose(page, 'thinking_level', 'low', 'Low')
  await toggle(page, 'fast')
  await page.waitFor('fetch("/api/sessions").then((r) => r.json()).then((b) => b.sessions.find((s) => location.hash.endsWith(s.id)).config.fast === false)', 10000)
  await page.waitFor(`document.querySelector(${JSON.stringify(row('fast'))}).disabled === false`, 10000)
  check('a value the agent refuses stays off: the switch shows what the agent confirmed, not what was asked', (await page.eval<string>(`document.querySelector(${JSON.stringify(row('fast'))}).getAttribute('aria-checked')`)) === 'false')
  await closeSettings(page)
  await choose(page, 'model', 'fake-smart', 'fake-smart')
  await choose(page, 'thinking_level', 'high', 'High')
  await toggle(page, 'fast')
  await page.waitFor(`document.querySelector(${JSON.stringify(row('fast'))}).getAttribute('aria-checked') === "true"`, 10000)
  await closeSettings(page)
  check('the fake agent confirms the chosen model and effort', (await ask(page, 'settings')) === 'settings: model=fake-smart effort=high fast=true mode=default')
  await shot('chosen')

  await sendInComposer(page, 'crash')
  await page.waitForSelector(ERROR_ROWS, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  await page.reload()
  await page.waitForSelector(SUMMARY)
  check('after a reload the settings show the choices the agent confirmed', JSON.stringify(await labels(page, ['model', 'thinking_level'])) === JSON.stringify(['fake-smart', 'High']), await labels(page, ['model', 'thinking_level']))
  const errorsBefore = await page.count(ERROR_ROWS)
  const restored = await ask(page, 'settings')
  check('the restarted agent resets its settings and Mishu puts them back, the effort after the model it depends on', restored === 'settings: model=fake-smart effort=high fast=true mode=default', restored)
  check('the restore raised no error', (await page.count(ERROR_ROWS)) === errorsBefore, await page.count(ERROR_ROWS))
  check('the settings still show the restored choices', JSON.stringify(await labels(page, ['model', 'thinking_level'])) === JSON.stringify(['fake-smart', 'High']))
  await shot('restored')

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  check('a new session starts on the last confirmed model and effort', JSON.stringify(await labels(page, ['model', 'thinking_level'])) === JSON.stringify(['fake-smart', 'High']), await labels(page, ['model', 'thinking_level']))
  check('the new session shows no error', (await page.count(ERROR_ROWS)) === 0)
  await shot('inherited')

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'codex' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  const codex = await labels(page, ['mode', 'model', 'reasoning_effort', 'collaboration_mode'])
  check('Codex shows its mode, model, effort and an option of a custom category as generic rows, in its own order', JSON.stringify(codex) === JSON.stringify(['Auto review', 'fake-fast', 'Medium', 'default']), codex)
  check('an effort the other agent has chosen but this one does not offer shows the agent default, with no error', (await page.count(ERROR_ROWS)) === 0)
  await choose(page, 'reasoning_effort', 'low', 'Low')
  await shot('codex')

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  check('an effort chosen for Codex carries to the other agent whose effort has another id', (await labels(page, ['thinking_level']))[0] === 'Low', await labels(page, ['thinking_level']))
}
