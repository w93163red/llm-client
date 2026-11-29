import { mockUrl } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="side-panel"]')
  await page.waitForSelector('[data-testid="panel-tab-messages"]')
  const tabs = await page.texts('[data-testid="side-panel"] [role=tab]')
  check('chip tabs come from the slots: Work, Review, Files, then Tasks and Messages for a team', tabs.join('|') === 'Work3|Review1|Files|Tasks3|Messages1', tabs)
  check('Work lists delegated sessions and background shells together', (await page.count('[data-testid="agent-work-view"] [data-testid="delegated-row"]')) === 3 && (await page.count('[data-testid="agent-work-view"] [data-testid="shell-row"]')) === 2)
  await shot('shells')

  await page.click('[data-testid="panel-tab-review"]')
  await page.click('[data-testid="working-row"] [title="Show shells in Work"]')
  await page.waitForSelector('[data-testid="panel-tab-agents"][aria-selected="true"]')
  check('the background-shell shortcut returns to Work', (await page.count('[data-testid="shell-row"]')) === 2)
  await page.click('[data-testid="panel-tab-review"]')
  await page.waitForSelector('[data-testid="review-view"]')
  check('Review shows the changed file', (await page.text('[data-testid="review-view"]'))?.includes('1 file changed') === true)
  await page.click('[data-testid="panel-tab-files"]')
  await page.waitForSelector('[data-testid="files-view"]')
  check('Files lists the touched paths', (await page.text('[data-testid="files-view"]'))?.includes('packages/client/src/retry.ts') === true)

  await page.click('[data-testid="child-chip"]')
  await page.waitForSelector('[data-testid="tasks-view"]')
  check('the child chip opens the Tasks tab', (await page.count('[data-testid="task-row"]')) === 3)
  const hrefs = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=task-row]")].map((a) => a.getAttribute("href"))')
  check('each task row links to its own session', hrefs.join('|') === '#/sessions/s-review|#/sessions/s-timers|#/sessions/s-ci', hrefs)
  check('no subagent tab is added to the panel', (await page.count('[data-testid="panel-tab-subagent"]')) === 0)
  await shot('tasks')

  await page.click('[data-testid="panel-tab-messages"]')
  await page.waitForSelector('[data-testid="messages-view"]')
  const states = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=message-row]")].map((r) => r.dataset.state)')
  check('Messages lists the queued and the delivered message', states.join('|') === 'queued|delivered', states)
  await shot('messages')

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-tracing'))
  await page.waitForSelector('[data-testid="panel-tab-files"]')
  const alone = await page.texts('[data-testid="side-panel"] [role=tab]')
  check('a session outside any team has no Tasks or Messages tab', alone.join('|') === 'Work|Review1|Files', alone)
  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.waitForSelector('[data-testid="panel-tab-tasks"]')

  await page.click('button[aria-label="Close side panel"]')
  await page.waitFor('document.querySelector("[data-testid=side-panel]") === null')
  check('the whole panel closes', true)
  await page.click('button[aria-label="Show side panel"]')
  await page.waitForSelector('[data-testid="side-panel"]')
  check('and reopens from the header toggle', true)
}
