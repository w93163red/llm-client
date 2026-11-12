import { sendInComposer, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const chip = (id: string) => `[data-testid="config-chip-${id}"]`
const ERROR_ROWS = '[data-testid="error-row"]'

async function choose(page: Page, id: string, value: string, label: string): Promise<void> {
  await page.click(chip(id))
  await page.click(`[data-testid="config-value-${value}"]`)
  await page.waitFor(`document.querySelector(${JSON.stringify(chip(id))}).textContent.trim() === ${JSON.stringify(label)}`, 10000)
}

async function ask(page: Page, text: string): Promise<string> {
  const before = await page.count('[data-testid="assistant-text"]')
  await sendInComposer(page, text)
  await page.waitFor(`document.querySelectorAll("[data-testid=assistant-text]").length > ${String(before)} && document.querySelector("[data-testid=working-row]") === null`, 20000)
  return (await page.texts('[data-testid="assistant-text"]')).at(-1) ?? ''
}

const isOn = (page: Page, id: string) => page.eval<boolean>(`document.querySelector(${JSON.stringify(chip(id))}).getAttribute('aria-checked') === 'true'`)

// The server keeps the last confirmed choices of each agent for the whole launch, so a second run would
// start from the first run's choices. Setting the baseline through the chips makes the run repeatable.
// Choosing the value a chip already shows saves nothing, so each effort is set to Low first.
async function resetDefaults(page: Page, base: string, workspace: string): Promise<void> {
  const open = async (agent: string) => {
    await page.goto(`${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message: 'settings', folder: workspace, agent })
    await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  }
  await open('fake')
  await choose(page, 'model', 'fake-smart', 'fake-smart')
  if (await isOn(page, 'fast')) {
    await page.click(chip('fast'))
    await page.waitFor(`document.querySelector(${JSON.stringify(chip('fast'))}).getAttribute('aria-checked') === 'false'`, 10000)
  }
  await choose(page, 'model', 'fake-fast', 'fake-fast')
  await choose(page, 'thinking_level', 'low', 'Low')
  await choose(page, 'thinking_level', 'medium', 'Medium')
  await open('codex')
  await choose(page, 'reasoning_effort', 'low', 'Low')
  await choose(page, 'reasoning_effort', 'medium', 'Medium')
}

const chipLabels = (page: Page, ids: string[]) => page.eval<string[]>(`${JSON.stringify(ids)}.map((id) => document.querySelector('[data-testid="config-chip-' + id + '"]')?.textContent.trim() ?? null)`)

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('agent-config needs a real-server run: launch with MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real')
  await page.goto(`${base}?theme=light#/new`)
  const codexIsFake = await page.eval<boolean>('fetch("/api/agents").then((r) => r.json()).then((b) => b.agents.find((a) => a.id === "codex")?.env?.MISHU_FAKE_PROFILE === "codex")')
  if (!codexIsFake) throw new Error('agent-config needs the fake Codex profile: launch with MISHU_DEV_FAKE_CODEX=1')

  await resetDefaults(page, base, info.workspace)

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  check('the composer shows the model, effort and fast mode the agent advertises', JSON.stringify(await chipLabels(page, ['model', 'thinking_level', 'fast'])) === JSON.stringify(['fake-fast', 'Medium', 'Fast mode']), await chipLabels(page, ['model', 'thinking_level', 'fast']))
  check('the effort chip is found by its category although its id is not "effort"', (await page.eval<string>(`document.querySelector(${JSON.stringify(chip('thinking_level'))}).dataset.category`)) === 'thought_level')
  const placement = await page.eval<{ model: number; fast: number; send: number }>(`({
    model: document.querySelector(${JSON.stringify(chip('model'))}).getBoundingClientRect().right,
    fast: document.querySelector(${JSON.stringify(chip('fast'))}).getBoundingClientRect().right,
    send: document.querySelector('[data-testid="send-button"]').getBoundingClientRect().left })`)
  check('the first option sits next to Send and the later ones go left of it', placement.model <= placement.send && placement.fast < placement.model, placement)
  check('a boolean option is a switch', (await page.eval<string>(`document.querySelector(${JSON.stringify(chip('fast'))}).getAttribute('role')`)) === 'switch')
  await page.click(chip('thinking_level'))
  await shot('effort-menu')
  await page.click(`[data-testid="config-value-medium"]`)

  await choose(page, 'thinking_level', 'low', 'Low')
  await page.click(chip('fast'))
  await page.waitFor('fetch("/api/sessions").then((r) => r.json()).then((b) => b.sessions.find((s) => location.hash.endsWith(s.id)).config.fast === false)', 10000)
  await page.waitFor(`document.querySelector(${JSON.stringify(chip('fast'))}).disabled === false`, 10000)
  check('a value the agent refuses stays off: the chip shows what the agent confirmed, not what was asked', (await page.eval<string>(`document.querySelector(${JSON.stringify(chip('fast'))}).getAttribute('aria-checked')`)) === 'false')
  await choose(page, 'model', 'fake-smart', 'fake-smart')
  await choose(page, 'thinking_level', 'high', 'High')
  await page.click(chip('fast'))
  await page.waitFor(`document.querySelector(${JSON.stringify(chip('fast'))}).getAttribute('aria-checked') === "true"`, 10000)
  check('the fake agent confirms the chosen model and effort', (await ask(page, 'settings')) === 'settings: model=fake-smart effort=high fast=true mode=default')
  await shot('chosen')

  await sendInComposer(page, 'crash')
  await page.waitForSelector(ERROR_ROWS, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  await page.reload()
  await page.waitForSelector(chip('model'))
  check('after a reload the chips show the choices the agent confirmed', JSON.stringify(await chipLabels(page, ['model', 'thinking_level'])) === JSON.stringify(['fake-smart', 'High']), await chipLabels(page, ['model', 'thinking_level']))
  const errorsBefore = await page.count(ERROR_ROWS)
  const restored = await ask(page, 'settings')
  check('the restarted agent resets its settings and Mishu puts them back, the effort after the model it depends on', restored === 'settings: model=fake-smart effort=high fast=true mode=default', restored)
  check('the restore raised no error', (await page.count(ERROR_ROWS)) === errorsBefore, await page.count(ERROR_ROWS))
  check('the chips still show the restored choices', JSON.stringify(await chipLabels(page, ['model', 'thinking_level'])) === JSON.stringify(['fake-smart', 'High']))
  await shot('restored')

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  check('a new session starts on the last confirmed model and effort', JSON.stringify(await chipLabels(page, ['model', 'thinking_level'])) === JSON.stringify(['fake-smart', 'High']), await chipLabels(page, ['model', 'thinking_level']))
  check('the new session shows no error', (await page.count(ERROR_ROWS)) === 0)
  await shot('inherited')

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'codex' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  const codex = await chipLabels(page, ['mode', 'model', 'reasoning_effort', 'collaboration_mode'])
  check('Codex shows its mode, model, effort and an option of a custom category as generic chips, in its own order', JSON.stringify(codex) === JSON.stringify(['Auto review', 'fake-fast', 'Medium', 'default']), codex)
  check('an effort the other agent has chosen but this one does not offer shows the agent default, with no error', (await page.count(ERROR_ROWS)) === 0)
  await choose(page, 'reasoning_effort', 'low', 'Low')
  await shot('codex')

  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
  check('an effort chosen for Codex carries to the other agent whose effort has another id', (await chipLabels(page, ['thinking_level']))[0] === 'Low', await chipLabels(page, ['thinking_level']))
}
