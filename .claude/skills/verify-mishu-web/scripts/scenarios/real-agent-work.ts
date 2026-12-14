import { awaitIdle, gate, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

export const chrome = {}

const TAB = '[data-testid="panel-tab-agents"]'
const VIEW = '[data-testid="agent-work-view"]'
const TASK = '[data-testid="task-item"]'
const SUBAGENT = '[data-testid="subagent-row"]'
const STRIP = '[data-testid="work-strip"]'
const TURN_MS = 20000

const statuses = (page: Page) => page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(TASK)})].map((item) => item.dataset.status)`)
const subagents = (page: Page) => page.eval<{ state: string; background: string; text: string; id: string }[]>(`[...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => ({ state: row.dataset.state, background: row.dataset.background, text: row.textContent, id: row.dataset.subagentId }))`)

async function begin(context: ScenarioContext, message: string): Promise<void> {
  const { page, base, run } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message, folder: run.workspace, agent: 'fake' })
  if ((await page.count('button[aria-label="Show side panel"]')) > 0) await page.click('button[aria-label="Show side panel"]')
}

async function openWork(page: Page): Promise<void> {
  await page.waitForSelector(TAB, 10000)
  await page.click(TAB)
  await page.waitForSelector(VIEW)
}

async function inAllLooks(context: ScenarioContext, label: string): Promise<void> {
  const { page, shot, check } = context
  await shot(`${label}-light`)
  await page.eval('document.documentElement.dataset.theme = "dark"')
  await shot(`${label}-dark`)
  await page.eval('document.documentElement.dataset.theme = "light"')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  await sleep(400)
  const overflow = await page.eval<{ page: number; client: number }>(`(() => { const view = document.querySelector(${JSON.stringify(VIEW)}); const panel = view.closest('[data-testid=side-panel]'); return { page: view.scrollWidth, client: panel.clientWidth } })()`)
  check(`${label}: at 360 px the Work view has no horizontal overflow`, overflow.page <= overflow.client, overflow)
  await shot(`${label}-narrow`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')
  if ((await page.count('button[aria-label="Show side panel"]')) > 0) await page.click('button[aria-label="Show side panel"]')
}

async function finishedTurn(context: ScenarioContext): Promise<void> {
  const { page, check } = context
  await begin(context, 'run-agent-work')
  await gate(context, 'a: the turn ends', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((text) => text.textContent.includes("All done.")) && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  await awaitIdle(page, TURN_MS)
  await openWork(page)
  const firstTab = await page.eval<string | null>('document.querySelector("[data-testid=side-panel] [role=tab]")?.getAttribute("aria-label") ?? null')
  check('a: the Work tab leads the tabs', firstTab === 'Work', firstTab)
  check('a: the task list shows every item done', JSON.stringify(await statuses(page)) === JSON.stringify(['completed', 'completed', 'completed']), await statuses(page))
  const rows = await subagents(page)
  check('a: both subagents are listed, finished, the second one background', rows.length === 2 && rows.every((row) => row.state === 'done') && rows[0]?.background === 'false' && rows[1]?.background === 'true', rows)
  check('a: the foreground subagent shows its result and tokens', rows[0]?.text.includes('Explore') === true && rows[0].text.includes('Find the routes') && rows[0].text.includes('12.4k tokens') && rows[0].text.includes('Explore found the routes in routes.ts.'), rows[0])
  check('a: the background subagent shows its handed-back report', rows[1]?.text.includes('The build is green.') === true, rows[1])
  check('a: the strip is gone once nothing is open or running', (await page.count(STRIP)) === 0)
  check('a: the tab counts nothing once everything is done', (await page.text(TAB))?.trim() === '', await page.text(TAB))
  await inAllLooks(context, 'a-done')
}

async function runningTurn(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-agent-work hold')
  await gate(context, 'b: the strip names the current task and shows how many are left', `document.querySelector(${JSON.stringify(STRIP)}) !== null && document.querySelector(${JSON.stringify(STRIP)}).textContent.includes('Current: Reading the config') && document.querySelector(${JSON.stringify(STRIP)}).textContent.endsWith('3 left')`, TURN_MS)
  await shot('b-strip')
  await page.click(STRIP)
  await page.waitForSelector(VIEW)
  await gate(context, 'b: the strip opens the Work tab, two subagents run', `document.querySelectorAll(${JSON.stringify(`${SUBAGENT}[data-state=running]`)}).length === 2`, 5000)
  const rows = await subagents(page)
  check('b: the background subagent shows while it runs after its Task call returned', rows[1]?.state === 'running' && rows[1].background === 'true', rows)
  check('b: the tab counts the two running subagents', (await page.text(TAB))?.trim() === '2', await page.text(TAB))
  check('b: the task list shows one item in progress', JSON.stringify(await statuses(page)) === JSON.stringify(['in_progress', 'pending', 'pending']), await statuses(page))
  await inAllLooks(context, 'b-running')

  const target = rows[1]?.id ?? ''
  await page.eval(`document.querySelectorAll(${JSON.stringify(SUBAGENT)})[1].click()`)
  await sleep(600)
  const opened = await page.eval<{ hash: string; header: string; scrolled: boolean }>(`({ hash: location.hash, header: document.querySelector('[data-testid=subagent-header]')?.textContent ?? '', scrolled: document.querySelector('[data-testid=transcript] [data-anchor]') !== null && document.querySelector('[data-testid=subagent-header]') === null })`)
  check('b: a click on a subagent row opens its session view, with its id in the address', opened.hash.endsWith(`/subagent/${target}`) && opened.header.includes('general-purpose') && opened.header.includes('running') && !opened.scrolled, opened)
  await shot('b-subagent-session')
  await page.click('[data-testid="subagent-back"]')
  await page.waitForSelector('[data-testid="stop-button"]', 5000)

  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=stop-button]") === null', 3000)
  await sleep(400)
  const stopped = await subagents(page)
  check('b: after Stop both subagents show as stopped', stopped.length === 2 && stopped.every((row) => row.state === 'stopped'), stopped)
  check('b: after Stop the item in progress shows as stopped, the pending ones stay pending', JSON.stringify(await statuses(page)) === JSON.stringify(['stopped', 'pending', 'pending']), await statuses(page))
  check('b: after Stop the strip names no current item and no running subagent, only the items left', (await page.text(STRIP)) === 'Plan2 left', await page.text(STRIP))
  await shot('b-stopped')
  await page.reload()
  await page.waitForSelector(TAB, 15000)
  await sleep(800)
  await openWork(page)
  const replay = await subagents(page)
  check('b: after a reload the same subagents and items replay as stopped', replay.length === 2 && replay.every((row) => row.state === 'stopped') && JSON.stringify(await statuses(page)) === JSON.stringify(['stopped', 'pending', 'pending']), replay)
  await shot('b-after-reload')
}

async function lateTurn(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-agent-work late')
  await gate(context, 'c: the background report arrives after the turn ended', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((text) => text.textContent.includes("The background subagent reported"))', TURN_MS)
  await sleep(1200)
  const carets = await page.eval<number>('document.querySelectorAll("[data-testid=assistant-text] .md-caret").length')
  check('c: no streaming caret is left on the text that came after the turn', carets === 0, carets)
  await openWork(page)
  const rows = await subagents(page)
  check('c: the background subagent is done after its late handback', rows.length === 2 && rows.every((row) => row.state === 'done'), rows)
  await shot('c-late')
  await page.reload()
  await page.waitForSelector(TAB, 15000)
  await sleep(800)
  check('c: after a reload the late text replays without a caret', (await page.eval<number>('document.querySelectorAll("[data-testid=assistant-text] .md-caret").length')) === 0)
}

async function todowriteTurn(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-agent-work todowrite')
  await gate(context, 'd: the turn ends', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((text) => text.textContent.includes("All done.")) && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  await openWork(page)
  check('d: a task list sent as todowrite tool calls shows the same list', JSON.stringify(await statuses(page)) === JSON.stringify(['completed', 'completed', 'completed']), await statuses(page))
  await shot('d-todowrite')
}

async function codexTurn(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-agent-work codex reactivate')
  await openWork(page)
  const [done, reactivated] = [
    `document.querySelectorAll('${SUBAGENT}[data-state=done]').length === 2`,
    `document.querySelectorAll('${SUBAGENT}[data-state=running]').length === 1`,
  ]
  await gate(context, 'e: the Start and Complete subagent calls give two finished rows', done)
  const before = await subagents(page)
  await shot('e-codex-first-completion')
  try {
    await gate(context, 'e: follow-up work reactivates the original row', reactivated, 4300)
  } finally {
    await shot('e-codex-followup')
  }
  const during = await subagents(page)
  check('e: the running row retains its id and sorts before the untouched finished row', during.length === 2 && during[0]?.id === before[0]?.id && during[0]?.state === 'running' && during[1]?.id === before[1]?.id && during[1]?.state === 'done', during)
  check('e: the transcript shows the same reactivated child', (await page.count('[data-testid="subagent-step"][data-state=running]')) === 1)
  await gate(context, 'e: the second completion closes the same row', done)
  check('e: both rows keep their original ids', JSON.stringify((await subagents(page)).map(({ id }) => id)) === JSON.stringify(before.map(({ id }) => id)))
  await shot('e-codex-second-completion')
}

export const run: Scenario = async (context) => {
  if (context.run.mode === 'mock') throw new Error('real-agent-work needs a real or built run: launch with MISHU_VERIFY_MODE=real')
  await finishedTurn(context)
  await runningTurn(context)
  await lateTurn(context)
  await todowriteTurn(context)
  await codexTurn(context)
}
