import { execFileSync } from 'node:child_process'
import { gate, MESSAGE, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const TRANSCRIPT = '[data-testid="transcript"]'
const SETTLE_MS = 500
const QUIET_MS = 4000
const OPEN_TOOL = '[data-testid="tool-row"][data-status="in_progress"], [data-testid="tool-row"][data-status="pending"], [data-testid="work-group"][data-status="running"]'
const IDLE_UI = `document.querySelector('[data-testid="send-button"]') !== null && document.querySelector('[data-testid="stop-button"]') === null && document.querySelector('[data-testid="working-row"]') === null && document.querySelector(${JSON.stringify(OPEN_TOOL)}) === null`

interface LogEvent {
  readonly kind: string
  readonly status?: { readonly state: string; readonly stopReason?: string }
  readonly ok?: boolean
}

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

const logOf = (page: Page, id: string): Promise<LogEvent[]> =>
  page.eval<LogEvent[]>(`(async () => {
    const controller = new AbortController()
    const response = await fetch('/api/sessions/' + encodeURIComponent(${JSON.stringify(id)}) + '/events', { signal: controller.signal })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (!buffer.includes('event: synced')) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
    }
    controller.abort()
    return buffer.split('\\n\\n').flatMap((frame) => {
      const line = frame.split('\\n').find((l) => l.startsWith('data: '))
      return line === undefined || frame.startsWith('event:') ? [] : [JSON.parse(line.slice(6))]
    })
  })()`)

async function snapshot(page: Page, id: string): Promise<Snapshot> {
  const view = await page.eval<{ text: string; toolStatuses: string[]; openTools: number }>(`({
    text: document.querySelector(${JSON.stringify(TRANSCRIPT)}).textContent,
    toolStatuses: [...document.querySelectorAll('[data-testid="tool-row"]')].map((row) => row.dataset.status),
    openTools: document.querySelectorAll(${JSON.stringify(OPEN_TOOL)}).length,
  })`)
  const events = await logOf(page, id)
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
