import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BIG_SESSION_ID, LAST_MESSAGE } from '../big-session-lib.ts'
import { gate, sleep } from '../scenario.ts'
import type { RunInfo, Scenario } from '../scenario.ts'

export const skip = (info: RunInfo): string | undefined => {
  if (info.mode === 'mock') return 'real-big-session needs a real or built run'
  if (!existsSync(join(info.data, 'sessions', `${BIG_SESSION_ID}.json`))) {
    return 'the run has no very long session. Generate one with `node scripts/make-big-session.ts <dir>` and launch with MISHU_VERIFY_SEED_DATA=<dir>'
  }
  return undefined
}

const TRACK_PAGE = `(() => {
  const Native = window.EventSource
  window.__streams = []
  window.EventSource = class extends Native {
    constructor(...args) {
      super(...args)
      window.__streams.push(this)
    }
  }
})()`
const SESSION_STREAMS = 'window.__streams.filter((s) => s.url.includes("/api/sessions/"))'
const TRANSCRIPT = '[data-testid="transcript"]'
const LAST_SHOWN = `[...document.querySelectorAll('[data-testid="assistant-text"]')].some((el) => el.textContent.includes(${JSON.stringify(LAST_MESSAGE)}))`
const OPEN_BUDGET_MS = 3000

export const run: Scenario = async ({ page, base, shot, check }) => {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: TRACK_PAGE })
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await page.goto('about:blank')
  const started = Date.now()
  await page.goto(`${base}?theme=light#/sessions/${BIG_SESSION_ID}`)
  await gate({ page, check }, 'the last message of the log over the backlog limit is on screen', LAST_SHOWN, 15000)
  const openedMs = Date.now() - started
  check(`the session opened within ${String(OPEN_BUDGET_MS)} ms (${String(openedMs)} ms)`, openedMs < OPEN_BUDGET_MS, openedMs)
  check('the transcript holds rows', (await page.count(`${TRANSCRIPT} [data-anchor]`)) > 0)
  await sleep(500)
  check('the transcript is at its end', await page.eval<boolean>(`(() => { const el = document.querySelector('${TRANSCRIPT}'); return Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) <= 2 })()`))
  await shot('desktop-1440x900')

  await sleep(3500)
  check('the session stream opened once and is still open: no reconnect loop', (await page.eval<number>(`${SESSION_STREAMS}.length`)) === 1 && (await page.eval<number>(`${SESSION_STREAMS}.filter((s) => s.readyState === 1).length`)) === 1)

  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await sleep(600)
  for (const label of ['Hide sidebar', 'Close side panel']) {
    if ((await page.count(`button[aria-label="${label}"]`)) > 0) await page.click(`button[aria-label="${label}"]`)
  }
  await sleep(500)
  check('the last message is still shown in a 390 px window', await page.eval<boolean>(LAST_SHOWN))
  await shot('narrow-390x844')
  await page.send('Emulation.clearDeviceMetricsOverride')
}
