import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { TerminalsResponse } from '@mishu/protocol'
import { gate, sendInComposer, startFakeSession } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const SCREEN = '[data-testid="terminal-view"] .xterm-rows'
const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 10000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleepMs(100)
  }
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-terminal needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  const runDir = join(info.data, '..')
  const api = (path: string, init?: RequestInit) => fetch(`${base}api${path}`, init)
  const terminalsOf = async (sessionId: string) => TerminalsResponse.parse(await (await api(`/sessions/${sessionId}/terminals`)).json()).terminals
  const screenText = () => page.eval<string>(`document.querySelector(${JSON.stringify(SCREEN)})?.innerText.replaceAll("\\n", "") ?? ''`)
  const typeLine = async (text: string) => {
    await page.click('[data-testid="terminal-view"] .xterm-screen')
    await page.send('Input.insertText', { text })
    await page.pressEnter()
  }
  const waitScreen = (needle: RegExp | string, what: string) =>
    until(async () => (typeof needle === 'string' ? (await screenText()).includes(needle) : needle.test(await screenText())), what)

  const session = await startFakeSession({ page, base, run: info, message: 'hello terminal' })

  await sendInComposer(page, 'termout')
  await page.waitForSelector('[data-testid="tool-terminal"] .xterm-rows', 15000)
  await page.waitFor('document.querySelector("[data-testid=tool-terminal] .xterm-rows")?.innerText.includes("red line")', 15000)
  const toolScreen = await page.eval<string>('document.querySelector("[data-testid=tool-terminal] .xterm-rows").innerText')
  check('a tool call terminal from the agent is drawn read-only in the tool card', toolScreen.includes('TERMINAL-MARKER first') && toolScreen.includes('red line'), toolScreen)
  check('the ANSI colours of the tool call terminal are applied', (await page.eval<string>('document.querySelector("[data-testid=tool-terminal] .xterm-fg-2")?.textContent ?? ""')).includes('TERMINAL-MARKER'))
  check('the tool card shows the exit code', (await page.texts('[data-testid="tool-row"]')).some((t) => t.includes('exit 0')))
  await page.click('[data-testid="tool-terminal"] .xterm-screen')
  await page.send('Input.insertText', { text: 'NOINPUT' })
  check('the tool card terminal takes no keyboard input', !(await page.eval<string>('document.querySelector("[data-testid=tool-terminal] .xterm-rows").innerText')).includes('NOINPUT'))
  await shot('tool-terminal')

  check('no terminal exists before the Terminal button is pressed', (await terminalsOf(session.id)).length === 0)
  await page.click('[data-testid="rail-terminal"]')
  await page.waitForSelector('[data-testid="terminal-view"][data-link="live"]', 15000)
  const [first] = await terminalsOf(session.id)
  check('the Terminal button opens a panel with one live shell in the session folder', first !== undefined && first.cwd === info.workspace && first.exit === undefined, first)
  if (first === undefined) throw new Error('no terminal was created')

  await typeLine('echo "MARK-$((20+22)) CWD=$PWD"')
  await waitScreen(/MARK-42 CWD=/, 'the echo marker')
  check('typing in the panel runs the command, and the marker shows with the session folder', (await screenText()).includes(`MARK-42 CWD=${info.workspace}`), await screenText())
  await shot('panel-marker')

  await typeLine('echo "SIZE1=$(stty size)"')
  await waitScreen(/SIZE1=\d+ \d+/, 'the first size')
  const sizeOf = async (label: string) => {
    const [, rows, cols] = new RegExp(`${label}=(\\d+) (\\d+)`).exec(await screenText()) ?? []
    return { rows: Number(rows), cols: Number(cols) }
  }
  const before = await sizeOf('SIZE1')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 640, deviceScaleFactor: 1, mobile: false })
  await until(async () => ((await terminalsOf(session.id))[0]?.cols ?? before.cols) !== before.cols, 'the server to see the new width')
  await typeLine('echo "SIZE2=$(stty size)"')
  await waitScreen(/SIZE2=\d+ \d+/, 'the second size')
  const after = await sizeOf('SIZE2')
  const server = (await terminalsOf(session.id))[0]
  check('resizing the window resizes the pty (stty size follows)', after.cols !== before.cols && after.cols === server?.cols && after.rows === server.rows, { before, after, server })
  await shot('resized')
  await page.send('Emulation.clearDeviceMetricsOverride')

  await page.reload()
  await gate({ page, check }, 'a reload opens the panel again on its own, because it was open', 'document.querySelector("[data-testid=terminal-view][data-link=live]") !== null', 15000)
  check('a reload leaves the shell running on the server', (await terminalsOf(session.id))[0]?.pid === first.pid && alive(first.pid))
  await waitScreen(`MARK-42 CWD=${info.workspace}`, 'the replayed marker')
  check('the reload attached to the same terminal, not a new one', (await terminalsOf(session.id)).length === 1 && (await page.count('[data-testid="terminal-tab"]')) === 1)
  await typeLine('echo "AFTER-$((1+2))"')
  await waitScreen(/AFTER-3(?!\d)/, 'live output after the reload')
  await shot('after-reload')

  await page.click('[aria-label="Hide terminal"]')
  await page.reload()
  await gate({ page, check }, 'a panel that was hidden stays closed after a reload', 'document.querySelector("[data-testid=rail-terminal]") !== null && document.querySelector("[data-testid=terminal-panel]") === null')
  await page.click('[data-testid="rail-terminal"]')
  await page.waitForSelector('[data-testid="terminal-view"][data-link="live"]', 15000)
  await waitScreen(`MARK-42 CWD=${info.workspace}`, 'the replayed marker after reopening')

  await page.click('[data-testid="terminal-new"]')
  await until(async () => (await terminalsOf(session.id)).length === 2, 'the second terminal')
  await page.waitFor('document.querySelectorAll("[data-testid=terminal-tab]").length === 2 && document.querySelector("[data-testid=terminal-view][data-link=live]") !== null', 15000)
  const second = (await terminalsOf(session.id)).find((t) => t.id !== first.id)
  if (second === undefined) throw new Error('the second terminal is missing')
  await typeLine('sleep 4545')
  await until(() => spawnSync('pgrep', ['-f', 'sleep 4545']).status === 0, 'the sleep to start')
  await page.click('[data-testid="terminal-tab"][aria-selected="true"] + button')
  await until(async () => (await terminalsOf(session.id)).length === 1, 'the closed terminal to leave the list')
  await until(() => !alive(second.pid), 'the closed shell to die')
  check('closing a tab kills its shell and the command running in it', !alive(second.pid) && spawnSync('pgrep', ['-f', 'sleep 4545']).status === 1)

  const other = (await (await api('/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', cwd: info.workspace }) })).json()) as { id: string }
  const kept = (await (await api(`/sessions/${other.id}/terminals`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cols: 80, rows: 24 }) })).json()) as { pid: number }
  appendFileSync(join(runDir, 'terminal-pids.txt'), `${String(kept.pid)}\n`)

  await page.goto(`${base}?theme=light#/sessions/${other.id}`)
  await gate({ page, check }, 'another session opens with its terminal panel closed', `location.hash.endsWith(${JSON.stringify(other.id)}) && document.querySelector("[data-testid=composer]") !== null && document.querySelector("[data-testid=terminal-panel]") === null`, 10000)
  await page.goto(`${base}?theme=light#/sessions/${session.id}`)
  await gate({ page, check }, 'the first session still has its panel open', 'document.querySelector("[data-testid=terminal-panel]") !== null')

  const deleted = await api(`/sessions/${session.id}`, { method: 'DELETE' })
  await until(() => !alive(first.pid), 'the session shell to die')
  check('deleting the session kills its shell', deleted.status === 200 && !alive(first.pid))
  check('a terminal of another session is untouched', alive(kept.pid))
}
