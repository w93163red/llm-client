import { awaitIdle, gate, sendInComposer, sleep, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'
import { withOwnServer } from '../plugins.ts'

const GRACE_WAIT_MS = 15000
const FILL_ROUNDS = 4
const TURN_MS = 20000
const SETTLE_MS = 400
const SCROLLED_UP_PX = 300
const SCROLL_TOLERANCE_PX = 2
const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '.repeat(9)
const TRANSCRIPT = '[data-testid="transcript"]'
const TERMINAL = '[data-testid="tool-terminal"] .xterm-rows'
const MARKER = 'TERMINAL-MARKER first'

const TRACK_PAGE = `(() => {
  const Native = window.EventSource
  window.__streams = []
  window.__resets = 0
  window.__sockets = []
  const NativeSocket = window.WebSocket
  window.WebSocket = class extends NativeSocket {
    constructor(...args) {
      super(...args)
      window.__sockets.push(this)
    }
  }
  window.EventSource = class extends Native {
    constructor(...args) {
      super(...args)
      this.addEventListener('reset', () => { window.__resets++ })
      window.__streams.push(this)
    }
  }
})()`

const setVisibility = (state: 'hidden' | 'visible') => `(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${JSON.stringify(state)} })
  document.dispatchEvent(new Event('visibilitychange'))
})()`

const SESSION_STREAMS = 'window.__streams.filter((s) => s.url.includes("/api/sessions/"))'
const READERS = 2
const OPEN_SESSION_STREAMS = `${SESSION_STREAMS}.filter((s) => s.readyState !== 2)`
const COUNT = (testid: string) => `document.querySelectorAll('[data-testid="${testid}"]').length`
const PANEL = '[data-testid="terminal-view"] .xterm-rows'
const PANEL_MARK = 'PANEL-MARK-7'
const PANEL_TEXT = `(document.querySelector(${JSON.stringify(PANEL)})?.innerText ?? "")`
const TERMINAL_TEXT = `(document.querySelector(${JSON.stringify(TERMINAL)})?.innerText ?? "")`
const TRANSCRIPT_TOP = `document.querySelector(${JSON.stringify(TRANSCRIPT)}).scrollTop`
const CLOSED_TERMINAL = '[data-testid="tool-row"] button[aria-expanded="false"]:has([title="Run ls"])'

export const run: Scenario = async ({ page, run: info, shot, check }) => {
  const step = { page, check }
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: TRACK_PAGE })
  await withOwnServer(info, 'resume-on-return', {}, async (server) => {
    const base = `${server.url}/`
    const post = (path: string, body: unknown) => fetch(`${server.url}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const hideAndWaitForRelease = async (label: string) => {
      await page.eval(setVisibility('hidden'))
      await gate(step, `${label}: after the grace period the session stream is closed`, `${OPEN_SESSION_STREAMS}.length === 0`, GRACE_WAIT_MS)
    }
    const waitForOneOpenStream = (label: string) => gate(step, `${label}: one session stream per reader is open again`, `${OPEN_SESSION_STREAMS}.length === ${String(READERS)}`, 15000)

    const session = await startFakeSession({ page, base, run: info, message: 'hello resume' })
    await page.click('[data-testid="rail-terminal"]')
    await page.waitForSelector('[data-testid="terminal-view"][data-link="live"]', 15000)
    await page.click('[data-testid="terminal-view"] .xterm-screen')
    await page.send('Input.insertText', { text: `echo ${PANEL_MARK}` })
    await page.pressEnter()
    await page.waitFor(`${PANEL_TEXT}.replaceAll("\\n", "").split(${JSON.stringify(PANEL_MARK)}).length > 2`, 15000)
    await sendInComposer(page, 'termout')
    await page.click(CLOSED_TERMINAL)
    await page.waitFor(`${TERMINAL_TEXT}.includes(${JSON.stringify(MARKER)})`, 15000)
    for (let i = 0; i < FILL_ROUNDS; i++) {
      await awaitIdle(page, TURN_MS)
      await sendInComposer(page, `${FILLER}${String(i)}`)
    }
    await awaitIdle(page, TURN_MS)
    await page.wheel(TRANSCRIPT, -SCROLLED_UP_PX)
    await sleep(SETTLE_MS)

    const before = await page.eval<{ users: number; assistants: number; tools: number; top: number }>(`({
      users: ${COUNT('user-bubble')}, assistants: ${COUNT('assistant-text')}, tools: ${COUNT('tool-row')}, top: ${TRANSCRIPT_TOP}
    })`)
    check('the transcript is scrolled up away from the end, with a tool terminal in it', before.top > 0 && before.tools > 0, before)
    await page.eval(`(() => {
      window.__row = document.querySelector('[data-testid="user-bubble"]')
      window.__terminal = document.querySelector('[data-testid="tool-terminal"]')
      window.__panel = document.querySelector('[data-testid="terminal-view"]')
      window.__resets = 0
    })()`)
    await shot('before-hide')

    await hideAndWaitForRelease('hidden past the grace period')
    const streamsBefore = await page.eval<number>(`${SESSION_STREAMS}.length`)
    const socketsBefore = await page.eval<number>('window.__sockets.length')
    await post(`/sessions/${session.id}/prompt`, { text: 'while hidden' })
    await sleep(1500)
    check('while hidden, nothing reaches the page: the rows did not change', (await page.eval<number>(COUNT('user-bubble'))) === before.users)

    await page.eval(setVisibility('visible'))
    await gate(step, 'back on the tab, the event that arrived meanwhile shows up', `${COUNT('user-bubble')} === ${String(before.users + 1)} && document.body.innerText.includes("echo: while hidden")`, 15000)
    await waitForOneOpenStream('return')
    const resumed = await page.eval<{ urls: string[]; resets: number; rowKept: boolean; terminalKept: boolean; users: number; assistants: number; tools: number; top: number; echoes: number }>(`({
      urls: ${SESSION_STREAMS}.slice(${String(streamsBefore)}).map((s) => s.url),
      resets: window.__resets,
      rowKept: window.__row.isConnected && window.__row === document.querySelector('[data-testid="user-bubble"]'),
      terminalKept: window.__terminal.isConnected && window.__terminal === document.querySelector('[data-testid="tool-terminal"]'),
      users: ${COUNT('user-bubble')}, assistants: ${COUNT('assistant-text')}, tools: ${COUNT('tool-row')}, top: ${TRANSCRIPT_TOP},
      echoes: [...document.querySelectorAll('[data-testid="assistant-text"]')].filter((e) => e.textContent === 'echo: while hidden').length,
    })`)
    check('the new streams ask for events after a cursor', resumed.urls.length === READERS && resumed.urls.every((url) => /\?after=[0-9a-f]{8}\.[0-9]+$/.test(url)), resumed.urls)
    check('the server sent no reset', resumed.resets === 0, resumed.resets)
    check('the first user row is the same DOM node as before, not rebuilt', resumed.rowKept)
    check('the tool terminal is the same DOM node', resumed.terminalKept)
    check('each new event appears once: one more user row, one more answer, the same tool rows', resumed.users === before.users + 1 && resumed.assistants === before.assistants + 1 && resumed.tools === before.tools && resumed.echoes === 1, resumed)
    check('the scroll position held', Math.abs(resumed.top - before.top) <= SCROLL_TOLERANCE_PX, { before: before.top, after: resumed.top })
    await page.eval(`window.__terminal.scrollIntoView({ block: 'center' })`)
    await gate(step, 'scrolled to the tool terminal, it draws its output', `${TERMINAL_TEXT}.includes(${JSON.stringify(MARKER)})`, 15000)
    const panel = await page.eval<{ kept: boolean; sockets: number; link: string | undefined; marks: number }>(`({
      kept: window.__panel.isConnected && window.__panel === document.querySelector('[data-testid="terminal-view"]'),
      sockets: window.__sockets.length,
      link: document.querySelector('[data-testid="terminal-view"]')?.dataset.link,
      marks: ${PANEL_TEXT}.replaceAll("\\n", "").split(${JSON.stringify(PANEL_MARK)}).length - 1,
    })`)
    check('the Terminal panel is the same DOM node, still live, with no new connection', panel.kept && panel.link === 'live' && panel.sockets === socketsBefore, { panel, socketsBefore })
    check('the Terminal panel still shows what was typed, once as the command and once as its output', panel.marks === 2, panel.marks)
    await shot('after-return')

    await awaitIdle(page, TURN_MS)
    const rowsBeforeRestart = await page.eval<{ users: number; assistants: number; tools: number }>(`({ users: ${COUNT('user-bubble')}, assistants: ${COUNT('assistant-text')}, tools: ${COUNT('tool-row')} })`)
    await page.eval('window.__resets = 0')
    await hideAndWaitForRelease('hidden while the server restarts')
    const streamsBeforeRestart = await page.eval<number>(`${SESSION_STREAMS}.length`)
    await server.stop()
    await server.start()
    await page.eval(setVisibility('visible'))
    await gate(step, 'after the restart the server resets each stream, because the cursor belongs to the old epoch', `window.__resets === ${String(READERS)}`, 15000)
    await waitForOneOpenStream('restart')
    await gate(step, 'the replay rebuilds the transcript', `${COUNT('user-bubble')} === ${String(rowsBeforeRestart.users)} && ${COUNT('assistant-text')} === ${String(rowsBeforeRestart.assistants)} && ${COUNT('tool-row')} === ${String(rowsBeforeRestart.tools)}`, 15000)
    await page.click(CLOSED_TERMINAL)
    await page.waitForSelector('[data-testid="tool-terminal"]')
    await page.eval(`document.querySelector('[data-testid="tool-terminal"]').scrollIntoView({ block: 'center' })`)
    await gate(step, 'scrolled to the tool terminal, the replay has drawn its output', `${TERMINAL_TEXT}.includes(${JSON.stringify(MARKER)})`, 15000)
    const restarted = await page.eval<{ urls: string[]; resets: number; users: number; assistants: number; tools: number; rowKept: boolean }>(`({
      urls: ${SESSION_STREAMS}.slice(${String(streamsBeforeRestart)}).map((s) => s.url),
      resets: window.__resets,
      users: ${COUNT('user-bubble')}, assistants: ${COUNT('assistant-text')}, tools: ${COUNT('tool-row')},
      rowKept: window.__row.isConnected,
    })`)
    check('the stream asked for events after the old cursor', restarted.urls.some((url) => /\?after=[0-9a-f]{8}\.[0-9]+$/.test(url)), restarted.urls)
    check('the state was replaced, not duplicated: same row counts as before the restart', restarted.users === rowsBeforeRestart.users && restarted.assistants === rowsBeforeRestart.assistants && restarted.tools === rowsBeforeRestart.tools, { before: rowsBeforeRestart, after: restarted })
    check('exactly one reset per stream', restarted.resets === READERS, restarted.resets)
    check('the old rows were thrown away by the reset', !restarted.rowKept)
    await shot('after-restart')
  })
}
