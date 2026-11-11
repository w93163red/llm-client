import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="side-panel"]')
  const tabs = await page.texts('[data-testid="side-panel"] [role=tab]')
  check('chip tabs come from the slot: Shells, Review, Files', tabs.join('|') === 'Shells2|Review1|Files', tabs)
  check('Shells lists the background shells', (await page.count('[data-testid="shell-row"]')) === 2)
  await shot('shells')

  await page.click('[data-testid="panel-tab-review"]')
  await page.waitForSelector('[data-testid="review-view"]')
  check('Review shows the changed file', (await page.text('[data-testid="review-view"]'))?.includes('1 file changed') === true)
  await page.click('[data-testid="panel-tab-files"]')
  await page.waitForSelector('[data-testid="files-view"]')
  check('Files lists the touched paths', (await page.text('[data-testid="files-view"]'))?.includes('packages/client/src/retry.ts') === true)

  await page.click('[data-testid="child-chip"]')
  await page.waitForSelector('[data-testid="panel-tab-subagent"]')
  check('the child chip opens a subagent transcript tab', (await page.count('[data-testid="panel-tab-subagent"]')) === 3)
  await page.waitFor('document.querySelector("[data-testid=side-panel]").textContent.includes("Three callers use")', 10000)
  check('the subagent transcript renders in the panel', true)
  await shot('subagent-tab')
  await page.click('button[aria-label="Close Review the retry patch"]')
  check('a subagent tab can be closed', (await page.count('[data-testid="panel-tab-subagent"]')) === 2)

  await page.click('button[aria-label="Close side panel"]')
  await page.waitFor('document.querySelector("[data-testid=side-panel]") === null')
  check('the whole panel closes', true)
  await page.click('button[aria-label="Show side panel"]')
  await page.waitForSelector('[data-testid="side-panel"]')
  check('and reopens from the header toggle', true)
}
