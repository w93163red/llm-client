import { closeSettings, openNewSessionSettings, pickAgentInSettings, pickWelcomeAgent, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const CONTROL = '[data-testid="session-settings"]'
const ROW = '[data-testid="model-picker"]'
const CURRENT = '[data-testid="model-current"]'

const remembered = (page: Page) => page.eval<string | null>('fetch("/api/agents/fake/model").then((r) => r.json()).then((b) => b.option?.currentValue ?? null)')
const modelCount = (page: Page) => page.count(ROW)

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('new-session-model needs a real-server run: launch with MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real')
  await page.goto(`${base}?theme=light#/new`)
  const codexIsFake = await page.eval<boolean>('fetch("/api/agents").then((r) => r.json()).then((b) => b.agents.find((a) => a.id === "codex")?.env?.MISHU_FAKE_PROFILE === "codex")')
  if (!codexIsFake) throw new Error('new-session-model needs the fake Codex profile: launch with MISHU_DEV_FAKE_CODEX=1')

  if ((await remembered(page)) === null) {
    await pickWelcomeAgent(page, { agent: 'fake', folder: info.workspace })
    await openNewSessionSettings(page)
    check('an agent that never ran here has no Model row', (await modelCount(page)) === 0)
    await closeSettings(page)
    await page.goto(`${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message: 'hello', folder: info.workspace, agent: 'fake' })
    await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "echo: hello"', 15000)
  }

  for (const theme of ['light', 'dark']) {
    await page.goto(`${base}?theme=${theme}#/new`)
    await pickWelcomeAgent(page, { agent: 'fake', folder: info.workspace })
    const before = await remembered(page)
    if (before === null) throw new Error('the server lists no model for the fake agent after a session ran')
    const target = before === 'fake-smart' ? 'fake-fast' : 'fake-smart'

    await openNewSessionSettings(page)
    await page.waitForSelector(ROW)
    check(`${theme}: the Model row sits under Agent and shows the remembered model`, (await page.text(CURRENT)) === before, await page.text(CURRENT))
    check(`${theme}: the row order is Agent then Model`, await page.eval<boolean>(`(() => { const rows = [...document.querySelectorAll('[data-row]')].map((r) => r.dataset.row); return rows.indexOf('agent') === 0 && rows.indexOf('model') === 1 })()`))
    check(`${theme}: the control names the agent and the model`, ((await page.text(CONTROL)) ?? '').trim() === `Fake agent, ${before}`, await page.text(CONTROL))
    await shot(`${theme}-model-row`)

    await page.click(ROW)
    await page.waitForSelector('[data-testid="config-menu-model"]')
    check(`${theme}: the model page lists both models and marks the current one`, (await page.eval<string>(`[...document.querySelectorAll('[data-testid^="config-value-"]')].map((e) => e.dataset.testid.slice(13) + ':' + e.getAttribute('aria-selected')).join(',')`)) === `fake-fast:${String(before === 'fake-fast')},fake-smart:${String(before === 'fake-smart')}`)
    await shot(`${theme}-model-values`)
    await page.click(`[data-testid="config-value-${target}"]`)
    await page.waitForSelector(ROW)
    check(`${theme}: picking goes back to the rows with the new model`, (await page.text(CURRENT)) === target, await page.text(CURRENT))
    check(`${theme}: the control names the picked model`, ((await page.text(CONTROL)) ?? '').trim() === `Fake agent, ${target}`, await page.text(CONTROL))
    await shot(`${theme}-model-picked`)

    await pickAgentInSettings(page, 'codex')
    await page.waitFor(`!(document.querySelector('${CURRENT}')?.textContent === ${JSON.stringify(target)})`)
    check(`${theme}: another agent does not inherit the pick`, !((await page.text(CONTROL)) ?? '').includes('Fake agent') && (await page.text(CURRENT)) !== target, await page.text(CONTROL))
    await pickAgentInSettings(page, 'fake')
    await page.waitFor(`document.querySelector('${CURRENT}')?.textContent === ${JSON.stringify(before)}`)
    check(`${theme}: coming back to the first agent shows its remembered model, not the dropped pick`, (await page.text(CURRENT)) === before, await page.text(CURRENT))

    await page.click(ROW)
    await page.waitForSelector('[data-testid="config-menu-model"]')
    await page.click(`[data-testid="config-value-${target}"]`)
    await page.waitForSelector(ROW)
    await closeSettings(page)
    await page.type('textarea[aria-label="Message"]', 'model')
    await page.waitFor('!document.querySelector("[data-testid=start-button]").disabled')
    await page.click('[data-testid="start-button"]')
    await page.waitFor('location.hash.startsWith("#/sessions/")', 15000)
    await page.waitFor(`document.querySelector("[data-testid=assistant-text]")?.textContent === ${JSON.stringify(`model: ${target}`)}`, 15000)
    check(`${theme}: the session starts on the picked model and the agent answers with it`, true)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
    check(`${theme}: the composer control names the picked model`, ((await page.text('[data-testid="config-settings"]')) ?? '').includes(target), await page.text('[data-testid="config-settings"]'))
    check(`${theme}: the server remembers it for the next session`, (await remembered(page)) === target, await remembered(page))
    await shot(`${theme}-started`)
  }
}
