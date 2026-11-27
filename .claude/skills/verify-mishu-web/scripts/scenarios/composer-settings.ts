import { closeSettings, openConfigSettings, openNewSessionSettings, pickAgentInSettings, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const key = (page: Page, name: 'ArrowDown' | 'ArrowUp', code: number) => page.pressChord(name, name, code, 0)
const focused = (page: Page) => page.eval<string | null>('document.activeElement?.dataset.testid ?? null')

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('composer-settings needs a real-server run: launch with MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real')
  for (const theme of ['light', 'dark']) {
    await page.goto(`${base}?theme=${theme}#/new`)
    await page.waitForSelector('[data-testid="session-settings"]')
    await page.waitFor('document.querySelector("[data-testid=session-settings]").textContent.trim() !== "No agent available"')
    check(`${theme}: the new-session bar has one settings control and no agent or ask-first chip`, (await page.count('[data-testid="session-settings"]')) === 1 && (await page.count('[data-testid="agent-picker"]')) === 0 && (await page.count('[data-testid="strict-toggle"]')) === 0)
    await openNewSessionSettings(page)
    check(`${theme}: focus lands on the first row when the popover opens`, (await focused(page)) === 'agent-picker', await focused(page))
    await shot(`${theme}-new-session-settings`)
    await page.click('[data-testid="agent-picker"]')
    await shot(`${theme}-new-session-agents`)
    await pickAgentInSettings(page, 'codex')
    check(`${theme}: picking an agent returns to the options, where Ask before edits is offered`, (await page.count('[data-testid="strict-toggle"]')) === 1)
    const modelRow = (await page.count('[data-testid="model-picker"]')) === 1
    await key(page, 'ArrowDown', 40)
    if (modelRow) {
      check(`${theme}: ArrowDown moves focus to the Model row an agent that already ran has`, (await focused(page)) === 'model-picker', await focused(page))
      await key(page, 'ArrowDown', 40)
    }
    check(`${theme}: ArrowDown moves focus to the next row`, (await focused(page)) === 'strict-toggle', await focused(page))
    await page.pressEnter()
    check(`${theme}: Enter on the switch turns it on and the control says so`, /^Codex(, [^,]+)?, Ask first$/.test(((await page.text('[data-testid="session-settings"]')) ?? '').trim()), await page.text('[data-testid="session-settings"]'))
    await shot(`${theme}-new-session-ask-first`)
    await closeSettings(page)
    check(`${theme}: Escape closes the popover and focus returns to the control`, (await focused(page)) === 'session-settings', await focused(page))

    await page.goto(`${base}?theme=${theme}#/new`)
    await startSessionFromWelcome({ page, message: 'settings', folder: info.workspace, agent: 'codex' })
    await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent.startsWith("settings:")', 15000)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
    check(`${theme}: the composer shows one control and its summary names the model and effort`, ((await page.text('[data-testid="config-settings"]')) ?? '').includes(', '), await page.text('[data-testid="config-settings"]'))
    await openConfigSettings(page)
    await shot(`${theme}-composer-settings`)
    await page.click('[data-testid="config-row-model"]')
    await shot(`${theme}-composer-model-values`)
    await closeSettings(page)
  }
}
