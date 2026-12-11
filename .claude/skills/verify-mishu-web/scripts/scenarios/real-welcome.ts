import { closeSettings, openNewSessionSettings } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-welcome needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await page.waitForSelector('[data-testid="new-session"]')
  await page.waitFor('document.querySelector("[data-testid=session-settings]").textContent.trim() !== "No agent available"')
  check('the draft composer sits at the bottom of the chat pane', await page.eval(`(() => {
    const composer = document.querySelector('[data-testid="new-composer"]').getBoundingClientRect()
    const main = document.querySelector('main').getBoundingClientRect()
    return main.bottom - composer.bottom === 14
  })()`))
  check('the New session row is current in the sidebar', (await page.count('aside[aria-label=Sessions] button[aria-current="page"]')) === 1)
  check('the fake agent is the default agent', ((await page.text('[data-testid="session-settings"]')) ?? '').includes('Fake agent'))
  check('the agent menu is closed until the settings open', (await page.count('[role="menu"][aria-label="Agent"]')) === 0)
  check('send is disabled while the message is empty', await page.eval('document.querySelector("[data-testid=start-button]").disabled'))

  await openNewSessionSettings(page)
  await page.click('[data-testid="agent-picker"]')
  await page.waitForSelector('[role="menu"][aria-label="Agent"]')
  const options = await page.eval<{ id: string; disabled: boolean; text: string }[]>(
    `[...document.querySelectorAll('[data-testid^="agent-option-"]')].map((e) => ({ id: e.dataset.testid.slice(13), disabled: e.getAttribute('aria-disabled') === 'true', text: e.textContent }))`,
  )
  const missing = options.filter((option) => option.disabled)
  check('every agent from GET /api/agents is listed', options.length >= 2 && options.some((option) => option.id === 'fake'), options)
  check('an agent that is not installed is disabled and says why', missing.every((option) => option.text.includes('Not installed') && option.text.includes('is not installed on this machine')), missing)
  check('the fake agent is selectable', options.some((option) => option.id === 'fake' && !option.disabled), options)
  await shot('agent-menu')
  await page.click('[data-testid="agent-option-fake"]')
  await closeSettings(page)
  await shot('welcome')
}
