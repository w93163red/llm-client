import { awaitIdle, gate, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const GROUP = '[data-testid="work-group"]'
const SUBAGENT = '[data-testid="subagent-group"]'
const ROW = '[data-testid="tool-row"]'
const PALETTE = '[data-testid="search-palette"]'
const RESULT = '[data-testid="search-result"]'
const META = 4
const TURN_MS = 20000
const SETTLE_MS = 500

interface GroupView {
  readonly title: string
  readonly expanded: string | null
  readonly status: string | null
}

const headerOf = (selector: string, index: number) => `document.querySelectorAll(${JSON.stringify(selector)})[${String(index)}]`

async function groups(page: Page, selector: string): Promise<GroupView[]> {
  return page.eval<GroupView[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((group) => {
    const button = group.querySelector('button')
    return { title: button.textContent, expanded: button.getAttribute('aria-expanded'), status: group.dataset.status ?? null }
  })`)
}

const toggle = (page: Page, selector: string, index: number) => page.eval(`${headerOf(selector, index)}.querySelector('button').click()`)

const answers = (page: Page) => page.texts('[data-testid="assistant-text"]').then((texts) => texts.map((text) => text.trim()))

async function begin(context: ScenarioContext, message: string, theme = 'light'): Promise<void> {
  const { page, base, run } = context
  await page.goto(`${base}?theme=${theme}#/new`)
  await startSessionFromWelcome({ page, message, folder: run.workspace, agent: 'fake' })
}

async function inAllLooks(context: ScenarioContext, label: string): Promise<void> {
  const { page, shot } = context
  await shot(`${label}-light`)
  await page.eval('document.documentElement.dataset.theme = "dark"')
  await shot(`${label}-dark`)
  await page.eval('document.documentElement.dataset.theme = "light"')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  if ((await page.count('button[aria-label="Close side panel"]')) > 0) await page.click('button[aria-label="Close side panel"]')
  await sleep(400)
  const overflow = await page.eval<{ page: number; client: number }>('(() => { const transcript = document.querySelector("[data-testid=transcript]"); return { page: transcript.scrollWidth, client: transcript.clientWidth } })()')
  context.check(`${label}: at 360 px the transcript has no horizontal overflow`, overflow.page <= overflow.client, overflow)
  await shot(`${label}-narrow`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')
}

async function collapsedTurn(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-work')
  await gate(context, 'a: the turn ends', 'document.querySelectorAll("[data-testid=assistant-text]").length > 0 && document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  const [group] = await groups(page, GROUP)
  check('a: thinking, two tool calls and the short text between them make one group', (await page.count(GROUP)) === 1, await page.count(GROUP))
  check('a: the header reads as a summary of the work', group?.title.includes('Thought, read 1 file, ran 1 command') === true, group)
  check('a: the group is collapsed and not running', group?.expanded === 'false' && group.status === 'done', group)
  check('a: no tool row or thinking row shows while it is collapsed', (await page.count(ROW)) === 0 && (await page.count('[data-testid="reasoning-row"]')) === 0)
  check('a: only the final answer shows as text; the narration is inside the group', JSON.stringify(await answers(page)) === JSON.stringify(['All done.']), await answers(page))
  await inAllLooks(context, 'a-collapsed')

  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(ROW)}).length === 2`)
  check('a: opening the group shows the existing rows: two tools, the thinking and the narration', (await page.count(ROW)) === 2 && (await page.count('[data-testid="reasoning-row"]')) === 1 && (await answers(page)).includes('Let me read the config.'), await answers(page))
  await inAllLooks(context, 'a-expanded')
  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(ROW)}).length === 0`)
  check('a: the header closes it again', (await groups(page, GROUP))[0]?.expanded === 'false')

  await toggle(page, GROUP, 0)
  await page.reload()
  await page.waitForSelector(GROUP, 15000)
  await sleep(800)
  const replay = (await groups(page, GROUP))[0]
  check('a: after a reload the same group and header replay, collapsed again', (await page.count(GROUP)) === 1 && replay?.title === group?.title && replay?.expanded === 'false', replay)
  await shot('a-after-reload')
}

async function searchJump(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await sleep(1500)
  await page.pressChord('k', 'KeyK', 75, META)
  await page.waitForSelector(PALETTE)
  await page.type('[data-testid="search-input"]', 'config.json')
  await page.waitForSelector(RESULT, 10000)
  const anchor = await page.eval<string | null>(`document.querySelector(${JSON.stringify(RESULT)}).dataset.anchor ?? null`)
  check('b: search finds the tool row inside the collapsed group', anchor?.startsWith('tool:') === true, anchor)
  await page.eval(`document.querySelector(${JSON.stringify(RESULT)}).click()`)
  await page.waitFor(`document.querySelector('[data-anchor=${JSON.stringify(anchor)}]') !== null`, 10000)
  await sleep(400)
  const landed = await page.eval<{ expanded: string | null; inView: boolean; flashed: boolean }>(`(() => {
    const target = document.querySelector('[data-anchor=${JSON.stringify(anchor)}]')
    const box = document.querySelector('[data-testid=transcript]').getBoundingClientRect()
    const at = target.getBoundingClientRect()
    return { expanded: document.querySelector(${JSON.stringify(GROUP)}).querySelector('button').getAttribute('aria-expanded'), inView: at.top >= box.top && at.bottom <= box.bottom, flashed: [...target.classList].some((name) => name.includes('jumped')) }
  })()`)
  check('b: the jump opens the group and lands on the row', landed.expanded === 'true' && landed.inView, landed)
  await shot('b-search-jump')
}

async function failedTool(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-work fail')
  await gate(context, 'c: the turn ends', 'document.querySelector("[data-testid=assistant-text]") !== null && document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  const [group] = await groups(page, GROUP)
  check('c: a group with a failed tool opens by itself and says so in its header', group?.expanded === 'true' && group.title.includes('1 failed'), group)
  check('c: the failed tool row is on screen', (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(ROW)})].map((row) => row.dataset.status)`)).includes('failed'))
  await shot('c-failed')
  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(ROW)}).length === 0`)
  check('c: the user can still close it', (await groups(page, GROUP))[0]?.expanded === 'false')
}

async function approval(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-work ask')
  await gate(context, 'd: the approval card shows', 'document.querySelector("[data-testid=approval-card]") !== null', TURN_MS)
  const [group] = await groups(page, GROUP)
  check('d: the group holding the tool that waits is open', group?.expanded === 'true', group)
  check('d: its tool row says it waits for approval', (await page.texts(ROW)).some((text) => text.includes('waiting for approval')))
  await toggle(page, GROUP, 0)
  await sleep(200)
  check('d: a click on the header does not hide a tool that waits', (await groups(page, GROUP))[0]?.expanded === 'true')
  await shot('d-approval')
  await page.click('[data-testid="permission-allow_once"]')
  await gate(context, 'd: after Allow the turn ends', 'document.querySelectorAll("[data-testid=assistant-text]").length > 0 && [...document.querySelectorAll("[data-testid=assistant-text]")].at(-1).textContent.trim() === "All done."', TURN_MS)
  await awaitIdle(page, TURN_MS)
  check('d: the answer shows outside the group', (await answers(page)).at(-1) === 'All done.', await answers(page))
  await shot('d-allowed')
}

async function stopMidGroup(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-work hold')
  await gate(context, 'e: the group runs and shows its current step in the header', `document.querySelector(${JSON.stringify(GROUP)})?.dataset.status === 'running' && document.querySelector(${JSON.stringify(GROUP)}).textContent.includes('Run npm run watch')`, TURN_MS)
  const [live] = await groups(page, GROUP)
  check('e: while the turn runs the group is collapsed and the header names the step', live?.expanded === 'false' && live.title.startsWith('Working'), live)
  await shot('e-running')
  const clickedAt = Date.now()
  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=working-row]") === null', SETTLE_MS * 4)
  check(`e: Send is back within ${String(SETTLE_MS)} ms of Stop`, Date.now() - clickedAt <= SETTLE_MS + 200, Date.now() - clickedAt)
  const [stopped] = await groups(page, GROUP)
  check('e: the stopped group is not running, opens, and counts the tool that was cut off as failed', stopped?.status === 'done' && stopped.expanded === 'true' && stopped.title.includes('1 failed'), stopped)
  await shot('e-stopped')
}

async function subagents(context: ScenarioContext): Promise<void> {
  const { page, check } = context
  await begin(context, 'run-subagents')
  await gate(context, 'f: the turn ends', 'document.querySelectorAll("[data-testid=assistant-text]").length > 1 && document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  const [outer] = await groups(page, GROUP)
  check('f: the two Task rows sit in one group, summarised as two subagents', (await page.count(GROUP)) === 1 && outer?.title.includes('Ran 2 subagents') === true, outer)
  check('f: the parent answer holds only the parent text', JSON.stringify(await answers(page)) === JSON.stringify(['Starting two subagents.', 'Both subagents finished.']), await answers(page))
  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(SUBAGENT)}).length === 2`)
  const nested = await groups(page, SUBAGENT)
  check('f: each Task row has its own collapsed group with its own summary', nested.length === 2 && nested.every((group) => group.expanded === 'false'), nested)
  check('f: the summaries name the subagent type and what it did', nested[0]?.title.startsWith('Explore: ') === true && nested[1]?.title.startsWith('Plan: ') === true && nested.every((group) => group.title.includes('ran 1 command') && group.title.includes('read 1 file')), nested)
  check('f: the Task rows show the type and the description', (await page.texts(ROW)).filter((text) => text.includes('Find the routes') || text.includes('Draft the plan')).length === 2, await page.texts(ROW))
  await inAllLooks(context, 'f-subagents-collapsed')
  await toggle(page, SUBAGENT, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(SUBAGENT)})[0].querySelectorAll('[data-testid=tool-row]').length === 2`)
  const inside = await page.eval<{ rows: number; text: string }>(`({ rows: document.querySelectorAll(${JSON.stringify(SUBAGENT)})[0].querySelectorAll('[data-testid=tool-row]').length, text: document.querySelectorAll(${JSON.stringify(SUBAGENT)})[0].textContent })`)
  check('f: opening one subagent shows its own tools, thinking and text, and not the other\'s', inside.rows === 2 && inside.text.includes('Explore found what it needed.') && !inside.text.includes('Plan found'), inside)
  await inAllLooks(context, 'f-subagents-expanded')
  await page.reload()
  await page.waitForSelector(GROUP, 15000)
  await sleep(800)
  const replay = (await groups(page, GROUP))[0]
  check('f: after a reload the group and the subagent steps replay', replay?.title === outer?.title && replay?.expanded === 'false', replay)
  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(SUBAGENT)}).length === 2`)
  check('f: the nested groups are back after a reload', (await groups(page, SUBAGENT)).map((group) => group.title).join('|') === nested.map((group) => group.title).join('|'))
}

async function stopMidSubagent(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-subagents hold')
  await gate(context, 'g: the group of the two subagents runs, its header names a subagent step', `document.querySelector(${JSON.stringify(GROUP)})?.dataset.status === 'running' && document.querySelector('[data-testid=stop-button]') !== null && /Explore|Plan/.test(document.querySelector(${JSON.stringify(GROUP)}).textContent)`, TURN_MS)
  await sleep(600)
  await shot('g-running')
  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(SUBAGENT)}).length === 2`)
  check('g: opened while running, each subagent group is running', (await groups(page, SUBAGENT)).every((group) => group.status === 'running' || group.status === 'done'), await groups(page, SUBAGENT))
  await shot('g-running-open')
  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=stop-button]") === null', 2000)
  await sleep(300)
  const states = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(ROW)})].map((row) => row.dataset.status)`)
  check('g: after Stop no Task row is still running', states.length > 0 && states.every((status) => status === 'failed' || status === 'completed'), states)
  check('g: after Stop no group shows as running', (await groups(page, `${GROUP}, ${SUBAGENT}`)).every((group) => group.status !== 'running'))
  await shot('g-stopped')
}

export const run: Scenario = async (context) => {
  const { run: info } = context
  if (info.mode === 'mock') throw new Error('real-work-group needs a real or built run: launch with MISHU_VERIFY_MODE=real')
  await collapsedTurn(context)
  await sessionIdOf(context.page)
  await searchJump(context)
  await failedTool(context)
  await approval(context)
  await stopMidGroup(context)
  await subagents(context)
  await stopMidSubagent(context)
}
