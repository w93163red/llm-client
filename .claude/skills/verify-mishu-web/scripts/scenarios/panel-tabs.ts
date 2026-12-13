import { mockUrl } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const PANEL = '[data-testid="side-panel"]'
const TAB = `${PANEL} [role=tab]`
const WORK = '[data-testid="panel-tab-agents"]'
const REVIEW = '[data-testid="panel-tab-review"]'

const tabNames = (page: Page) => page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(TAB)})].map((tab) => tab.getAttribute('aria-label'))`)

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.goto(mockUrl(base, '&theme=light'))
  await page.waitForSelector('[data-testid="side-panel"]')
  await page.waitForSelector('[data-testid="panel-tab-messages"]')
  const tabs = await tabNames(page)
  check('the tab icons have accessible names and counts, in slot order', tabs.join('|') === 'Work, 3|Review, 1|Files|Tasks, 3|Messages, 1', tabs)
  const text = await page.texts(TAB)
  check('the icons show only numeric badges as text', text.join('|') === '3|1||3|1' && await page.count(`${TAB} svg[aria-hidden="true"]`) === tabs.length, text)
  check('Work lists delegated sessions and background shells together', (await page.count('[data-testid="agent-work-view"] [data-testid="delegated-row"]')) === 3 && (await page.count('[data-testid="agent-work-view"] [data-testid="shell-row"]')) === 2)
  await shot('shells')

  await page.eval(`document.querySelector(${JSON.stringify(WORK)}).focus()`)
  await page.pressChord('ArrowRight', 'ArrowRight', 39, 0)
  check('keyboard ArrowRight moves focus from Work to Review', await page.eval<boolean>(`document.activeElement.matches(${JSON.stringify(REVIEW)})`))
  await page.pressEnter()
  await page.waitForSelector(`${REVIEW}[aria-selected="true"]`)
  check('keyboard Enter selects the Review icon and opens its view', await page.count('[data-testid="review-view"]') === 1)
  await page.click('[data-testid="working-row"] [title="Show shells in Work"]')
  await page.waitForSelector('[data-testid="panel-tab-agents"][aria-selected="true"]')
  check('the background-shell shortcut returns to Work', (await page.count('[data-testid="shell-row"]')) === 2)
  await page.click('[data-testid="panel-tab-review"]')
  await page.waitForSelector('[data-testid="review-view"]')
  check('Review shows the changed file', (await page.text('[data-testid="review-view"]'))?.includes('1 file changed') === true)
  await page.click('[data-testid="panel-tab-files"]')
  await page.waitForSelector('[data-testid="files-view"] button[title="packages"]')
  check('Files lists project entries', (await page.text('[data-testid="files-view"]'))?.includes('README.md') === true)
  await page.click('[data-testid="files-view"] button[title="packages"]')
  await page.click('[data-testid="files-view"] button[title="packages/client"]')
  await page.click('[data-testid="files-view"] button[title="packages/client/src"]')
  await page.waitForSelector('[data-testid="files-view"] button[title="packages/client/src/retry.ts"]')
  check('Files loads nested directories', (await page.count('[data-testid="files-view"] button[title="packages/client/src/retry.ts"]')) === 1)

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
  const alone = await tabNames(page)
  check('a session outside any team has no Tasks or Messages tab', alone.join('|') === 'Work|Review, 1|Files', alone)
  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.waitForSelector('[data-testid="panel-tab-tasks"]')

  await page.click('button[aria-label="Close side panel"]')
  await page.waitFor('document.querySelector("[data-testid=side-panel]") === null')
  check('the whole panel closes', true)
  await page.click('button[aria-label="Show side panel"]')
  await page.waitForSelector('[data-testid="side-panel"]')
  check('and reopens from the header toggle', true)

  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  try {
    await page.click('button[aria-label="Hide sidebar"]')
    await page.waitFor('document.querySelector("[data-panel-overlay]") !== null && innerWidth === 360')
    const visible = await page.eval<boolean>(`[...document.querySelectorAll(${JSON.stringify(TAB)})].every((tab) => {
      const box = tab.getBoundingClientRect()
      return tab.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })`)
    check('all five icon buttons fit and can be clicked at 360 px', visible)
    await page.click('[data-testid="panel-tab-messages"]')
    await page.waitForSelector('[data-testid="panel-tab-messages"][aria-selected="true"]')
    await shot('narrow')
  } finally {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  }
}
