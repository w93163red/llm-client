import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="session-row"]')
  await page.waitForSelector('[data-testid="bridge-widget"]')
  await page.waitFor('document.querySelector("[data-testid=transcript]")?.textContent.includes("Root cause")')

  check('left rail has the five entries', JSON.stringify(await page.eval('[...document.querySelectorAll("nav[aria-label=App] button")].map((b) => b.getAttribute("aria-label")).filter((l) => !l.startsWith("Theme"))')) === JSON.stringify(['Chat', 'Search', 'Plugins', 'Terminal', 'Settings']))
  check('sidebar brand reads Mishu', (await page.text('aside[aria-label=Sessions]'))?.includes('Mishu') === true)
  const folders = await page.texts('[data-testid="folder-group"] button[aria-expanded]')
  check('folders are grouped by working folder', folders.some((f) => f.startsWith('relay-sdk')) && folders.some((f) => f.startsWith('docs-site')), folders)
  const chip = await page.texts('[data-testid="child-chip"]')
  check('the parent row carries a child-count chip of 3 and no nested rows', chip.length === 1 && chip[0] === '3', chip)
  check('the Agent bridge widget is in the sidebar', (await page.text('[data-testid="bridge-widget"]'))?.startsWith('Agent bridge') === true)
  check('header crumbs show folder and session title', (await page.text('header'))?.includes('relay-sdk/Fix flaky retry test') === true)
  check('header has the agent chip with the Claude mark and no letter', (await page.text('[data-testid="agent-chip"]')) === 'Claude Code' && (await page.count('[data-testid="agent-chip"] svg[role="img"][data-agent="claude"]')) === 1)
  check('composer shows context meter and one settings control that names the model', (await page.text('[data-testid="context-meter"]')) === 'Context 14%' && (await page.text('[data-testid="config-settings"]'))?.startsWith('claude-opus-5-5') === true)
  check('the composer shows no other option control until the settings open', (await page.count('[data-testid^="config-row-"]')) === 0 && (await page.count('[data-testid="config-settings"]')) === 1)
  await shot('chat-light')
}
