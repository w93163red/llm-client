import { awaitIdle, gate, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

export const chrome = {}

const GROUP = '[data-testid="work-group"]'
const SUBAGENT = '[data-testid="subagent-step"]'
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
  const replies = ['Let me read the config.', 'Now the tests.', 'All done.']
  const groupedRows = `${GROUP} ${ROW}`
  await begin(context, 'run-work batch')
  await gate(context, 'a: the turn ends', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((reply) => reply.textContent === "All done.") && document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  const [group] = await groups(page, GROUP)
  check('a: adjacent tools form a group', (await page.count(GROUP)) === 1, await page.count(GROUP))
  check('a: the header summarizes the contiguous work', group?.title === 'Ran 1 command, read 2 files', group)
  check('a: the group is collapsed and not running', group?.expanded === 'false' && group.status === 'done', group)
  check('a: no grouped tool shows while it is collapsed', (await page.count(groupedRows)) === 0)
  check('a: replies between steps stay visible in order with the group closed', JSON.stringify(await answers(page)) === JSON.stringify(replies), await answers(page))
  await inAllLooks(context, 'a-collapsed')

  await page.click(`${GROUP} button[aria-expanded]`)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(groupedRows)}).length === 3`)
  check('a: opening the group reveals its tools while the replies stay in place', JSON.stringify(await answers(page)) === JSON.stringify(replies), await answers(page))
  await inAllLooks(context, 'a-expanded')
  await page.click(`${GROUP} button[aria-expanded]`)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(groupedRows)}).length === 0`)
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
  await page.type('[data-testid="search-input"]', 'fixture-1.txt')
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
  check('c: a closed group reports the failed tool in its header', group?.expanded === 'false' && group.title.endsWith('failed'), group)
  await toggle(page, GROUP, 0)
  await page.waitForSelector(ROW)
  check('c: the failed tool row is on screen', (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(ROW)})].map((row) => row.dataset.status)`)).includes('failed'))
  await shot('c-failed')
  await toggle(page, GROUP, 0)
  await page.waitFor(`document.querySelectorAll(${JSON.stringify(`${GROUP} ${ROW}`)}).length === 0`)
  check('c: the user can still close it', (await groups(page, GROUP))[0]?.expanded === 'false')
}

async function recoveredTool(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-work retry')
  await gate(context, 'i: the turn ends', 'document.querySelector("[data-testid=assistant-text]") !== null && document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  const [group] = await groups(page, GROUP)
  const failed = group?.title.includes('failed') === true
  check('i: a failed call that the agent retried successfully leaves the closed header without failed', group?.expanded === 'false' && !failed, group)
  await shot('i-retried-collapsed')
  await toggle(page, GROUP, 0)
  await page.waitForSelector(ROW)
  const statuses = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(ROW)})].map((row) => row.dataset.status)`)
  check('i: the failed tool row keeps its own failed status inside the open group', statuses.includes('failed') && statuses.at(-1) === 'completed', statuses)
  await shot('i-retried-expanded')
}

async function approval(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-work ask')
  await gate(context, 'd: the approval card shows', 'document.querySelector("[data-testid=approval-card]") !== null', TURN_MS)
  const [group] = await groups(page, GROUP)
  check('d: the group holding the tool that waits is open', group?.expanded === 'true', group)
  check('d: its tool row says it waits for approval', (await page.texts(ROW)).some((text) => text.includes('waiting for approval')))
  await page.click(`${GROUP} button[aria-expanded]`)
  await gate(context, 'd: the same header collapses the group and still reports the wait', `document.querySelector('${GROUP} button[aria-expanded=false]')?.textContent.includes('waiting for approval') === true`)
  check('d: the approval card remains visible below the transcript', (await page.count('[data-testid="approval-card"]')) === 1)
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
  check('e: while the turn runs the collapsed header is the current step', live?.expanded === 'false' && live.title === 'Run npm run watch', live)
  await shot('e-running')
  const header = await page.eval<{ children: number; clipped: boolean; description: string | null }>(`(() => {
    const title = document.querySelector(${JSON.stringify(GROUP)}).querySelector('span[title]');
    title.textContent = 'cd workspace/some/deeply/nested/folder/of/evidence/20261128-12142 && rg -n something'.repeat(4);
    return { children: title.parentElement.childElementCount, clipped: title.scrollWidth > title.clientWidth, description: title.parentElement.getAttribute('aria-description') };
  })()`)
  check('e: the running step is a single title that truncates a long command and keeps its status description', header.children === 2 && header.clipped && header.description === 'Running', header)
  await shot('e-long-title')
  const clickedAt = Date.now()
  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=working-row]") === null', SETTLE_MS * 4)
  check(`e: Send is back within ${String(SETTLE_MS)} ms of Stop`, Date.now() - clickedAt <= SETTLE_MS + 200, Date.now() - clickedAt)
  const [stopped] = await groups(page, GROUP)
  check('e: the stopped group stays closed and counts the interrupted tool as failed', stopped?.status === 'done' && stopped.expanded === 'false' && stopped.title.endsWith('failed'), stopped)
  await shot('e-stopped')
}

async function subagents(context: ScenarioContext): Promise<void> {
  const { page, check } = context
  await begin(context, 'run-subagents interleaved')
  await gate(context, 'f: the turn ends', 'document.querySelectorAll("[data-testid=assistant-text]").length > 1 && document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', TURN_MS)
  const rows = await page.eval<{ text: string; state: string }[]>(`[...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => ({ text: row.textContent, state: row.dataset.state }))`)
  check('f: the two Task rows are two subagent rows of their own, with no group around them', rows.length === 2 && (await page.count(GROUP)) === 0, rows)
  check('f: the rows show the type, the description, the state and the step count', rows[0]?.text.includes('Explore') === true && rows[0].text.includes('Find the routes') && rows[0].text.includes('done') && rows[0].text.includes('2 steps') && rows[1]?.text.includes('Plan') === true && rows[1].text.includes('Draft the plan'), rows)
  check('f: the parent answer holds only the parent text, and no step of a subagent shows', JSON.stringify(await answers(page)) === JSON.stringify(['Starting two subagents.', 'Both subagents finished.']) && (await page.count(ROW)) === 0, await answers(page))
  await inAllLooks(context, 'f-subagents')
  await page.click(`${SUBAGENT}[title*="Explore"]`)
  await page.waitForSelector('[data-testid="subagent-header"]', 5000)
  await sleep(400)
  const inside = await page.eval<{ rows: number; text: string }>('({ rows: document.querySelectorAll("[data-testid=tool-row]").length, text: document.querySelector("[data-testid=transcript]").textContent })')
  check('f: opening one subagent shows its own prompt, tools, thinking and text, and not the other\'s', inside.text.includes('Find the routes in this repository.') && inside.text.includes('Explore found what it needed.') && !inside.text.includes('Plan found'), inside)
  const childGroup = (await groups(page, GROUP))[0]
  check('f: the subagent\'s short reply stays visible while its group is collapsed', childGroup?.expanded === 'false' && (await answers(page)).includes('Explore finished scanning. I will read the file now.'), await answers(page))
  await page.reload()
  await page.waitForSelector('[data-testid="subagent-header"]', 15000)
  await sleep(800)
  check('f: after a reload the subagent session replays', (await page.text('[data-testid="subagent-header"]'))?.includes('Explore') === true)
  await page.click('[data-testid="subagent-back"]')
  await page.waitForSelector(SUBAGENT, 5000)
  check('f: the way back shows the two rows again', (await page.count(SUBAGENT)) === 2)
}

async function stopMidSubagent(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-subagents hold')
  await gate(context, 'g: both subagent rows run, and the group around nothing is running', `document.querySelectorAll(${JSON.stringify(`${SUBAGENT}[data-state=running]`)}).length === 2 && document.querySelector('[data-testid=stop-button]') !== null`, TURN_MS)
  await sleep(600)
  await shot('g-running')
  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=stop-button]") === null', 2000)
  await sleep(300)
  const states = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(SUBAGENT)})].map((row) => row.dataset.state)`)
  check('g: after Stop no subagent row is still running', states.length === 2 && states.every((state) => state === 'stopped' || state === 'failed' || state === 'done'), states)
  await shot('g-stopped')
}

async function foldAtTail(context: ScenarioContext): Promise<void> {
  const { page } = context
  const header = `${GROUP} button[aria-expanded]`
  const reachable = (expanded: boolean) => `(() => {
    const button = document.querySelector(${JSON.stringify(header)})
    if (button?.getAttribute('aria-expanded') !== ${JSON.stringify(String(expanded))}) return false
    const { left, top, width, height } = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(left + width / 2, top + height / 2))
  })()`

  await begin(context, 'run-work long')
  await gate(context, 'h: the long turn finishes', 'document.querySelectorAll("[data-testid=assistant-text]").length > 0', TURN_MS)
  await awaitIdle(page, TURN_MS)
  await gate(context, 'h: the long group starts collapsed with its button visible', reachable(false))
  await page.click(header)
  await gate(context, 'h: the long group opens', `document.querySelectorAll(${JSON.stringify(ROW)}).length === 42`)
  await sleep(SETTLE_MS)
  await gate(context, 'h: its fold button stays reachable after expanding at the end of the chat', reachable(true))
  await page.click(header)
  await gate(context, 'h: the same button closes the long group again', reachable(false))
}

export const run: Scenario = async (context) => {
  const { run: info } = context
  if (info.mode === 'mock') throw new Error('real-work-group needs a real or built run: launch with MISHU_VERIFY_MODE=real')
  await collapsedTurn(context)
  await sessionIdOf(context.page)
  await searchJump(context)
  await failedTool(context)
  await recoveredTool(context)
  await approval(context)
  await stopMidGroup(context)
  await subagents(context)
  await stopMidSubagent(context)
  await foldAtTail(context)
}
