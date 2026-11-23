import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="active-row"]')

  const groups = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=active-row]")].map((r) => r.dataset.group)')
  check('the list shows needs-you, running, and the running subagent under its parent', JSON.stringify(groups) === JSON.stringify(['needs-you', 'running', 'running']), groups)
  const nested = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=active-row][data-nested]")].map((r) => r.textContent)')
  check('only the subagent row is nested, and it names its parent', nested.length === 1 && nested[0]?.includes('Codex, from Fix flaky retry test') === true, nested)
  check('the two finished subagents are folded into one line under the parent', (await page.text('[data-testid="active-folded"]')) === '2 finished, not opened yet')
  const rows = await page.texts('[data-testid="active-row"]')
  check('needs-you row names the agent and folder', rows[0]?.includes('Add request tracing hooks') === true && rows[0].includes('Claude Code, relay-sdk'), rows[0])
  check('a subagent row names its parent', rows.some((r) => r.includes('Codex, from Fix flaky retry test')), rows)
  check('the section header counts entries, two', (await page.text('[data-testid="active-list"]'))?.startsWith('Active2') === true)
  await shot('active-list')

  await page.click('[data-testid="active-folded"]')
  const opened = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=active-row]")].map((r) => r.dataset.group)')
  check('opening the fold lists the finished subagents after the running one', JSON.stringify(opened) === JSON.stringify(['needs-you', 'running', 'running', 'unseen', 'unseen']), opened)
  await shot('active-list-unfolded')
  await page.click('[data-testid="active-folded"]')

  await page.click('[data-testid="active-row"][data-group="needs-you"]')
  await page.waitFor('location.hash === "#/sessions/s-tracing"')
  await page.waitFor('document.querySelector("[data-testid=session-title]")?.textContent === "Add request tracing hooks"')
  check('clicking a row opens that session', true)
}
