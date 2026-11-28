import { execFileSync } from 'node:child_process'
import { eventLogOf, gate, MESSAGE, pressQueueKey, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const TRANSCRIPT = '[data-testid="transcript"]'
const SETTLE_MS = 500
const QUIET_MS = 4000
const OPEN_TOOL = '[data-testid="tool-row"][data-status="in_progress"], [data-testid="tool-row"][data-status="pending"], [data-testid="work-group"][data-status="running"]'
const IDLE_UI = `document.querySelector('[data-testid="send-button"]') !== null && document.querySelector('[data-testid="stop-button"]') === null && document.querySelector('[data-testid="working-row"]') === null && document.querySelector(${JSON.stringify(OPEN_TOOL)}) === null`

interface Snapshot {
  readonly text: string
  readonly lateText: number
  readonly lateThought: number
  readonly openTools: number
  readonly toolStatuses: readonly string[]
  readonly log: readonly string[]
  readonly lastEvents: readonly string[]
}

const count = (text: string, needle: string): number => text.split(needle).length - 1

async function snapshot(page: Page, id: string): Promise<Snapshot> {
  const view = await page.eval<{ text: string; toolStatuses: string[]; openTools: number }>(`({
    text: document.querySelector(${JSON.stringify(TRANSCRIPT)}).textContent,
    toolStatuses: [...document.querySelectorAll('[data-testid="tool-row"]')].map((row) => row.dataset.status),
    openTools: document.querySelectorAll(${JSON.stringify(OPEN_TOOL)}).length,
  })`)
  const events = await eventLogOf(page, id)
  const log = events.map((e) => e.kind)
  const reasoning = events.filter((e) => e.kind === 'reasoning.delta').length
  return {
    text: view.text,
    lateText: count(view.text, 'late text'),
    lateThought: reasoning,
    openTools: view.openTools,
    toolStatuses: view.toolStatuses,
    log,
    lastEvents: events.slice(-3).map((e) => (e.kind === 'status' ? `status:${e.status?.state ?? ''}:${e.status?.stopReason ?? ''}` : e.kind === 'tool.end' ? `tool.end:${String(e.ok)}` : e.kind)),
  }
}

async function sendText(page: Page, text: string): Promise<void> {
  await page.replaceText(MESSAGE, text)
  await page.click('[data-testid="send-button"]')
}

async function pressStop(page: Page): Promise<{ readonly clickedAt: number; readonly idleAfterMs: number | null }> {
  const clickedAt = Date.now()
  await page.click('[data-testid="stop-button"]')
  const deadline = clickedAt + SETTLE_MS
  while (Date.now() <= deadline) {
    if (await page.eval<boolean>(IDLE_UI)) return { clickedAt, idleAfterMs: Date.now() - clickedAt }
    await sleep(20)
  }
  return { clickedAt, idleAfterMs: null }
}

const statusOf = (page: Page, id: string) =>
  page.eval<string>(`fetch("/api/sessions").then((r) => r.json()).then((body) => body.sessions.find((s) => s.id === ${JSON.stringify(id)}).status)`)

function shellProcesses(command: string): string {
  try {
    return execFileSync('pgrep', ['-f', command], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

async function stopsIgnoringStop(context: ScenarioContext, label: string): Promise<{ id: string; before: Snapshot }> {
  const { page, base, run: info, shot, check } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'ignore-stop 3000', folder: info.workspace, agent: 'fake' })
  const id = await sessionIdOf(page)
  await gate(context, `${label}: text streams from the agent`, '[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.includes("late text 3"))', 15000)
  await gate(context, `${label}: the composer shows Stop while it streams`, 'document.querySelector("[data-testid=stop-button]") !== null')
  await gate(context, `${label}: the tool row is in progress`, `document.querySelector(${JSON.stringify(OPEN_TOOL)}) !== null`)
  await shot(`${label}-before-stop`)
  const { clickedAt, idleAfterMs } = await pressStop(page)
  check(`${label}: within ${String(SETTLE_MS)} ms of Stop the composer shows Send, no working row, no open tool`, idleAfterMs !== null, { idleAfterMs })
  await sleep(Math.max(0, clickedAt + SETTLE_MS - Date.now()))
  const early = await snapshot(page, id)
  await shot(`${label}-at-500ms`)
  check(`${label}: the turn shows as stopped (status idle, stopReason cancelled, last event of the log)`, early.lastEvents.at(-1) === 'status:idle:cancelled', early.lastEvents)
  check(`${label}: the tool row the turn opened is not spinning`, early.openTools === 0 && early.toolStatuses.length === 1 && early.toolStatuses[0] === 'failed', early.toolStatuses)
  check(`${label}: the server reports the session idle`, (await statusOf(page, id)) === 'idle')
  await sleep(Math.max(0, clickedAt + QUIET_MS - Date.now()))
  const late = await snapshot(page, id)
  await shot(`${label}-at-4s`)
  check(`${label}: the transcript text did not change between 0.5 s and 4 s after Stop`, early.text === late.text, { early: early.text.length, late: late.text.length })
  check(`${label}: no new late text`, early.lateText === late.lateText, { early: early.lateText, late: late.lateText })
  check(`${label}: no new late thought in the event log`, early.lateThought === late.lateThought, { early: early.lateThought, late: late.lateThought })
  check(`${label}: the event log did not grow after Stop`, early.log.length === late.log.length, { early: early.log.length, late: late.log.length, last: late.lastEvents })
  check(`${label}: the composer still shows Send and the tool is still not spinning after 4 s`, await page.eval<boolean>(IDLE_UI))
  return { id, before: late }
}

export const run: Scenario = async (context) => {
  const { page, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-stop needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')

  const first = await stopsIgnoringStop(context, 'a')
  await page.reload()
  await page.waitForSelector(TRANSCRIPT, 15000)
  await page.waitForSelector('[data-testid="composer"]', 15000)
  await sleep(1000)
  const replay = await snapshot(page, first.id)
  await shot('d-after-reload')
  check('d: after a reload the transcript replays the same text', replay.text === first.before.text, { before: first.before.text.length, after: replay.text.length })
  check('d: after a reload there is no late text beyond what was shown', replay.lateText === first.before.lateText && replay.lateThought === first.before.lateThought)
  check('d: after a reload the composer shows Send and no tool spins', await page.eval<boolean>(IDLE_UI))

  const digits = String(10000 + Math.floor(Math.random() * 90000))
  const command = `sleep 3${digits}`
  await sendText(page, `run-shell ${command}`)
  await gate(context, 'b: the shell tool row is in progress', `document.querySelector(${JSON.stringify(OPEN_TOOL)}) !== null`, 15000)
  await gate(context, 'b: the composer shows Stop', 'document.querySelector("[data-testid=stop-button]") !== null')
  check('b: the shell process exists before Stop', shellProcesses(command) !== '', shellProcesses(command))
  await shot('b-before-stop')
  const shellStop = await pressStop(page)
  check('b: within 500 ms of Stop the composer shows Send and the shell tool row is not in progress', shellStop.idleAfterMs !== null, shellStop)
  const rows = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=tool-row]")].map((r) => r.dataset.status)')
  check('b: the shell tool row shows failed (the first row is the earlier turn)', rows.at(-1) === 'failed', rows)
  await shot('b-after-stop')
  const deadline = Date.now() + 3000
  while (shellProcesses(command) !== '' && Date.now() < deadline) await sleep(100)
  check('b: the shell process is gone within 3 s of Stop', shellProcesses(command) === '', shellProcesses(command))

  await stopThenPong(context)
  await stopAfterSteer(context)
  await stopWithQueuedMessage(context)
  await typedAfterStopWhileQueuePaused(context)
}

async function stopThenPong(context: ScenarioContext): Promise<void> {
  const { page, base, run: info, shot, check } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'ignore-stop 3000', folder: info.workspace, agent: 'fake' })
  await gate(context, 'c: text streams from the agent', '[...document.querySelectorAll("[data-testid=assistant-text]")].some((e) => e.textContent.includes("late text 2"))', 15000)
  const { idleAfterMs } = await pressStop(page)
  check('c: Send is back within 500 ms of Stop', idleAfterMs !== null, { idleAfterMs })
  await sendText(page, 'pong')
  const pong = 'document.querySelectorAll("[data-testid=user-bubble]").length === 2'
  await gate(context, 'c: the pong prompt is accepted as the second user message', pong, 15000)
  await gate(context, 'c: the answer arrives', 'document.querySelectorAll("[data-testid=assistant-text]")[document.querySelectorAll("[data-testid=assistant-text]").length - 1]?.textContent === "pong"', 20000)
  await gate(context, 'c: the turn ends', 'document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', 10000)
  await sleep(1500)
  const after = await page.eval<{ texts: string[]; tail: string }>(`(() => {
    const bubbles = [...document.querySelectorAll('[data-testid="user-bubble"]')]
    const last = bubbles[bubbles.length - 1]
    const transcript = document.querySelector(${JSON.stringify(TRANSCRIPT)})
    const range = document.createRange()
    range.setStartAfter(last)
    range.setEndAfter(transcript.lastChild)
    const texts = [...transcript.querySelectorAll('[data-testid="assistant-text"]')].filter((e) => last.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING).map((e) => e.textContent)
    return { texts, tail: range.toString() }
  })()`)
  check('c: the answer to pong is exactly pong, nothing else after the pong message', after.texts.length === 1 && after.texts[0] === 'pong', after.texts)
  check('c: no late text or late thought after the pong message', !after.tail.includes('late text') && !after.tail.includes('late thought'), after.tail)
  await shot('c-pong')
  await page.reload()
  await page.waitForSelector(TRANSCRIPT, 15000)
  await sleep(1000)
  const replay = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=assistant-text]")].map((e) => e.textContent)')
  check('c: after a reload the last answer is still exactly pong', replay.at(-1) === 'pong', replay)
}

const BLOCK = '[data-testid="queued-messages"]'
const RUNNING = 'document.querySelector("[data-testid=stop-button]") !== null'
const bubbles = '[...document.querySelectorAll("[data-testid=user-bubble]")].map((b) => b.textContent).join("|")'
const replies = '[...document.querySelectorAll("[data-testid=assistant-text]")].map((b) => b.textContent).join("|")'
const queuedTexts = '[...document.querySelectorAll("[data-testid=queued-text]")].map((e) => e.textContent).join("|")'

async function startSlowSession(context: ScenarioContext, label: string): Promise<string> {
  const { page, base, run: info } = context
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'slow', folder: info.workspace, agent: 'fake' })
  await gate(context, `${label}: the first turn streams and the composer shows Stop`, `${RUNNING} && ${replies}.includes('part 1')`, 15000)
  return sessionIdOf(page)
}

async function stopAfterSteer(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  const id = await startSlowSession(context, 'e')
  await sendText(page, 'steer then stop')
  await gate(context, 'e: the steered message is in the transcript and the agent answered it while the turn runs', `${bubbles}.includes('steer then stop') && ${replies}.includes('steered: steer then stop') && ${RUNNING}`, 8000)
  check('e: the steered message did not go to the queue', await page.eval<boolean>(`document.querySelector(${JSON.stringify(BLOCK)}) === null`))
  const before = (await eventLogOf(page, id)).filter((e) => e.kind === 'status' && e.status?.state === 'running').length
  await shot('e-before-stop')
  const { clickedAt, idleAfterMs } = await pressStop(page)
  check(`e: within ${String(SETTLE_MS)} ms of Stop after a steered message the composer shows Send, no working row, no open tool`, idleAfterMs !== null, { idleAfterMs })
  await sleep(Math.max(0, clickedAt + SETTLE_MS - Date.now()))
  const early = await snapshot(page, id)
  check('e: the turn shows as stopped (status idle, stopReason cancelled, last event of the log)', early.lastEvents.at(-1) === 'status:idle:cancelled', early.lastEvents)
  check('e: the server reports the session idle', (await statusOf(page, id)) === 'idle')
  await sleep(Math.max(0, clickedAt + 3500 - Date.now()))
  const late = await snapshot(page, id)
  await shot('e-after-stop')
  check('e: the transcript text did not change 0.5 s to 3.5 s after Stop', early.text === late.text, { early: early.text.length, late: late.text.length })
  check('e: the event log did not grow after Stop', early.log.length === late.log.length, { early: early.log.length, late: late.log.length })
  check('e: no queue block is shown and no turn was started after Stop', await page.eval<boolean>(`document.querySelector(${JSON.stringify(BLOCK)}) === null && ${IDLE_UI}`))
  const after = (await eventLogOf(page, id)).filter((e) => e.kind === 'status' && e.status?.state === 'running').length
  check('e: Stop did not start another turn (same count of running status events)', after === before, { before, after })
}

async function stopWithQueuedMessage(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await startSlowSession(context, 'f')
  await page.replaceText(MESSAGE, 'queued for stop')
  await pressQueueKey(page)
  await gate(context, 'f: Option+Enter puts the message in the queue block', `${queuedTexts} === 'queued for stop'`, 5000)
  const { idleAfterMs } = await pressStop(page)
  check('f: within 500 ms of Stop the composer shows Send', idleAfterMs !== null, { idleAfterMs })
  await gate(context, 'f: the queued message pauses at Stop with Resume queue', `document.querySelector(${JSON.stringify(BLOCK)})?.dataset.paused === "true" && document.querySelector("[data-testid=queued-resume]") !== null`, 8000)
  check('f: the heading says nothing is sent until the user resumes', ((await page.text(BLOCK)) ?? '').includes('Queue paused after Stop (1). Nothing is sent until you resume it.'))
  await shot('f-paused')
  await sleep(3500)
  check('f: 3.5 s after Stop the queued message has not been sent', await page.eval<boolean>(`!${bubbles}.includes('queued for stop') && ${queuedTexts} === 'queued for stop' && ${IDLE_UI}`))
  await page.click('[data-testid="queued-resume"]')
  await gate(context, 'f: Resume queue sends it and the agent answers', `${bubbles}.endsWith('queued for stop') && ${replies}.includes('echo: queued for stop')`, 15000)
}

async function typedAfterStopWhileQueuePaused(context: ScenarioContext): Promise<void> {
  const { page, shot, check } = context
  await startSlowSession(context, 'g')
  await page.replaceText(MESSAGE, 'older queued')
  await pressQueueKey(page)
  await gate(context, 'g: the older message is queued', `${queuedTexts} === 'older queued'`, 5000)
  const { idleAfterMs } = await pressStop(page)
  check('g: Send is back within 500 ms of Stop', idleAfterMs !== null, { idleAfterMs })
  await gate(context, 'g: the queue is paused', `document.querySelector(${JSON.stringify(BLOCK)})?.dataset.paused === "true"`, 8000)
  await page.replaceText(MESSAGE, 'slow')
  await page.click('[data-testid="send-button"]')
  await gate(context, 'g: a message typed after Stop is sent at once and starts a turn', `${RUNNING} && document.querySelectorAll("[data-testid=user-bubble]").length === 2`, 8000)
  check('g: the older message stays queued and the queue stays paused', await page.eval<boolean>(`${queuedTexts} === 'older queued' && document.querySelector(${JSON.stringify(BLOCK)}).dataset.paused === "true"`))
  await sendText(page, 'steer past the paused queue')
  await gate(context, 'g: a message sent while that turn runs goes to the agent at once', `${bubbles}.endsWith('steer past the paused queue') && ${replies}.includes('steered: steer past the paused queue')`, 8000)
  check('g: the paused queue still holds only the older message and is still paused', await page.eval<boolean>(`${queuedTexts} === 'older queued' && document.querySelector(${JSON.stringify(BLOCK)}).dataset.paused === "true"`))
  await shot('g-steered-past-paused-queue')
  await gate(context, 'g: the turn ends', 'document.querySelector("[data-testid=stop-button]") === null && document.querySelector("[data-testid=working-row]") === null', 20000)
  await sleep(1500)
  check('g: after the turn the older message has still not been sent', await page.eval<boolean>(`${queuedTexts} === 'older queued' && !${bubbles}.includes('older queued') && document.querySelector(${JSON.stringify(BLOCK)}).dataset.paused === "true"`))
  await page.click('[data-testid="queued-remove"]')
  await gate(context, 'g: removing the last queued message clears the pause', `document.querySelector(${JSON.stringify(BLOCK)}) === null`, 8000)
}
