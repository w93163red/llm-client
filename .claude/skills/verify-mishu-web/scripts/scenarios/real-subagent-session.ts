import { gate, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const GROUP = '[data-testid="work-group"]'
const ROW = '[data-testid="subagent-step"]'
const WORK_ROW = '[data-testid="subagent-row"]'
const HEADER = '[data-testid="subagent-header"]'
const BACK = '[data-testid="subagent-back"]'
const TOOL = '[data-testid="tool-row"]'
const TAB = '[data-testid="panel-tab-agents"]'
const PALETTE = '[data-testid="search-palette"]'
const RESULT = '[data-testid="search-result"]'
const META = 4
const TURN_MS = 20000
const TURN_DONE = '[...document.querySelectorAll("[data-testid=assistant-text]")].some((text) => text.textContent.includes("All done.")) && document.querySelector("[data-testid=stop-button]") === null'

export const chrome = {}

const hash = (page: Page) => page.eval<string>('location.hash')
const answers = (page: Page) => page.texts('[data-testid="assistant-text"]').then((texts) => texts.map((text) => text.trim()))
const groupState = (page: Page, selector: string) => page.eval<{ expanded: string | null; title: string }[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((group) => ({ expanded: group.querySelector('button').getAttribute('aria-expanded'), title: group.querySelector('button').textContent }))`)

async function begin(context: ScenarioContext, message: string): Promise<void> {
  const { page, base, run } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message, folder: run.workspace, agent: 'fake' })
  if ((await page.count('button[aria-label="Show side panel"]')) > 0) await page.click('button[aria-label="Show side panel"]')
}

async function looks(context: ScenarioContext, label: string, scroller: string): Promise<void> {
  const { page, shot, check } = context
  await shot(`${label}-light`)
  await page.eval('document.documentElement.dataset.theme = "dark"')
  await shot(`${label}-dark`)
  await page.eval('document.documentElement.dataset.theme = "light"')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  if ((await page.count('button[aria-label="Close side panel"]')) > 0) await page.click('button[aria-label="Close side panel"]')
  await sleep(400)
  const overflow = await page.eval<{ page: number; client: number }[]>(`['[data-testid=transcript]', ${JSON.stringify(scroller)}].map((selector) => { const element = document.querySelector(selector); return { page: element.scrollWidth, client: element.clientWidth } })`)
  check(`${label}: at 360 px the transcript and the header have no horizontal overflow`, overflow.every((box) => box.page <= box.client), overflow)
  await shot(`${label}-narrow`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')
  if ((await page.count('button[aria-label="Show side panel"]')) > 0) await page.click('button[aria-label="Show side panel"]')
}

async function parentTranscript(context: ScenarioContext): Promise<void> {
  const { page, check } = context
  await begin(context, 'run-agent-work fail')
  await gate(context, 'a: the turn ends', TURN_DONE, TURN_MS)
  await sleep(600)
  const groups = await groupState(page, GROUP)
  check('a: the parent has one group of its own steps, collapsed and not red, though a subagent step failed', groups.length === 1 && groups[0]?.expanded === 'false' && !groups[0].title.includes('failed'), groups)
  check('a: the group header is a summary of the two reads, with no failure noted', groups[0]?.title.includes('read 2 files') === true, groups)
  const rows = await page.eval<{ text: string; state: string }[]>(`[...document.querySelectorAll(${JSON.stringify(ROW)})].map((row) => ({ text: row.textContent, state: row.dataset.state }))`)
  check('a: each subagent is one row with its type, description, state and step count', rows.length === 2 && rows[0]?.text.includes('Explore') === true && rows[0].text.includes('Find the routes') && rows[0].text.includes('2 steps') && rows[1]?.text.includes('general-purpose') === true && rows[1].text.includes('Watch the build'), rows)
  check('a: no step of a subagent shows in the transcript', (await page.count(TOOL)) === 0 && (await page.count('[data-testid="reasoning-row"]')) === 0, await page.count(TOOL))
  check('a: the parent text holds only the parent answer', JSON.stringify(await answers(page)) === JSON.stringify(['All done.']), await answers(page))
  await looks(context, 'a-parent', '[data-testid="transcript"]')
}

async function fromTranscriptRow(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await page.eval(`document.querySelectorAll(${JSON.stringify(ROW)})[0].click()`)
  await page.waitForSelector(HEADER, 5000)
  await sleep(500)
  check('b: a click on the transcript row opens the subagent session at its own address', (await hash(page)).includes('/subagent/'), await hash(page))
  const head = await page.text(HEADER)
  check('b: the header names the type, the description and the state, and links back to the parent', head?.includes('Explore') === true && head.includes('Find the routes') && head.includes('done') && (await page.count(BACK)) === 1, head)
  check('b: the prompt is the opening message', (await page.text('[data-testid="user-bubble"]'))?.trim() === 'Find the routes in this repository.', await page.text('[data-testid="user-bubble"]'))
  const groups = await groupState(page, GROUP)
  check('b: its collapsed group stays quiet about a failed step the subagent got past', groups.length === 1 && groups[0]?.expanded === 'false' && !groups[0].title.includes('failed'), groups)
  await page.click(`${GROUP} button[aria-expanded="false"]`)
  await page.waitForSelector(TOOL)
  check('b: the failed step is on screen', (await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(TOOL)})].map((row) => row.dataset.status)`)).includes('failed'))
  check('b: its report is the answer', (await answers(page)).some((text) => text.includes('Explore found the routes in routes.ts.')), await answers(page))
  check('b: it has no composer and no parent step', (await page.count('[data-testid="composer"]')) === 0 && (await page.count('[data-testid="subagent-note"]')) === 1)
  await looks(context, 'b-subagent', '[data-testid="subagent-header"]')
  await page.reload()
  await page.waitForSelector(HEADER, 15000)
  await sleep(800)
  check('b: after a reload the same subagent session replays', (await page.text(HEADER))?.includes('Find the routes') === true && (await page.count(GROUP)) === 1, await hash(page))
  await shot('b-after-reload')
  await page.click(BACK)
  await page.waitForSelector(ROW, 5000)
  await sleep(300)
  check('b: the way back returns to the parent transcript with its rows', !(await hash(page)).includes('/subagent/') && (await page.count(ROW)) === 2 && (await page.count(HEADER)) === 0, await hash(page))
}

async function fromWorkTab(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await page.click(TAB)
  await page.waitForSelector(WORK_ROW, 5000)
  await page.eval(`document.querySelectorAll(${JSON.stringify(WORK_ROW)})[1].click()`)
  await page.waitForSelector(HEADER, 5000)
  await sleep(500)
  check('c: a click on a subagent row of the Work tab opens its session instead of scrolling', (await hash(page)).includes('/subagent/') && (await page.text(HEADER))?.includes('Watch the build') === true, await hash(page))
  check('c: the background subagent shows its handed-back report as the answer', (await answers(page)).some((text) => text.includes('The build is green.')), await answers(page))
  check('c: the header marks it as background', (await page.text(HEADER))?.includes('background') === true)
  await shot('c-from-work-tab')
  await page.eval('history.back()')
  await page.waitForSelector(ROW, 5000)
  check('c: the browser back button also returns to the parent', !(await hash(page)).includes('/subagent/'), await hash(page))
}

async function searchHit(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await page.pressChord('k', 'KeyK', 75, META)
  await page.waitForSelector(PALETTE)
  await page.type('[data-testid="search-input"]', 'check-routes')
  await page.waitForSelector(RESULT, 10000)
  const anchor = await page.eval<string | null>(`document.querySelector(${JSON.stringify(RESULT)}).dataset.anchor ?? null`)
  check('d: search finds the step that sits inside the subagent', anchor?.startsWith('tool:') === true, anchor)
  await page.eval(`document.querySelector(${JSON.stringify(RESULT)}).click()`)
  await page.waitFor(`document.querySelector(${JSON.stringify(HEADER)}) !== null && document.querySelector('[data-anchor=${JSON.stringify(anchor)}]') !== null`, 10000)
  await sleep(500)
  const landed = await page.eval<{ inView: boolean }>(`(() => { const target = document.querySelector('[data-anchor=${JSON.stringify(anchor)}]'); const box = document.querySelector('[data-testid=transcript]').getBoundingClientRect(); const at = target.getBoundingClientRect(); return { inView: at.top >= box.top && at.bottom <= box.bottom } })()`)
  check('d: the hit opens the subagent session at that step', (await hash(page)).includes('/subagent/') && landed.inView, { hash: await hash(page), landed })
  await shot('d-search-hit')
  await page.click(BACK)
  await page.waitForSelector(ROW, 5000)
  await sleep(800)
  check('d: after going back the user is not pulled into the subagent again', !(await hash(page)).includes('/subagent/'), await hash(page))
}

async function liveUpdates(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-agent-work slow')
  await page.waitForSelector(ROW, 15000)
  await page.eval(`document.querySelectorAll(${JSON.stringify(ROW)})[0].click()`)
  await page.waitForSelector(HEADER, 5000)
  check('e: a subagent that still runs shows as running, with its prompt and no steps yet', (await page.text(HEADER))?.includes('running') === true && (await page.count(TOOL)) === 0 && (await page.count('[data-testid="user-bubble"]')) === 1, await page.text(HEADER))
  await shot('e-running')
  await gate(context, 'e: its steps arrive while the view is open and the state turns done', `document.querySelectorAll('[data-testid=tool-row], ${GROUP}').length > 0 && document.querySelector(${JSON.stringify(HEADER)}).textContent.includes('done')`, 20000)
  check('e: the step count in the header follows', /1 step(?!s)/.test((await page.text(HEADER)) ?? ''), await page.text(HEADER))
  await shot('e-done')
}

async function stopped(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await begin(context, 'run-agent-work hold')
  await page.waitForSelector(`${ROW}[data-state=running]`, 15000)
  await page.eval(`document.querySelectorAll(${JSON.stringify(ROW)})[1].click()`)
  await page.waitForSelector(HEADER, 5000)
  check('f: a running background subagent opens as running', (await page.text(HEADER))?.includes('running') === true, await page.text(HEADER))
  await page.click(BACK)
  await page.waitForSelector('[data-testid="stop-button"]', 5000)
  await page.click('[data-testid="stop-button"]')
  await page.waitFor('document.querySelector("[data-testid=stop-button]") === null', 3000)
  await sleep(400)
  await page.eval(`document.querySelectorAll(${JSON.stringify(ROW)})[1].click()`)
  await page.waitForSelector(HEADER, 5000)
  check('f: after Stop the subagent session shows as stopped', (await page.text(HEADER))?.includes('stopped') === true, await page.text(HEADER))
  await shot('f-stopped')
}

export const run: Scenario = async (context) => {
  if (context.run.mode === 'mock') throw new Error('real-subagent-session needs a real run (fake agent): launch with MISHU_VERIFY_MODE=real')
  await parentTranscript(context)
  await fromTranscriptRow(context)
  await fromWorkTab(context)
  await searchHit(context)
  await liveUpdates(context)
  await stopped(context)
}
