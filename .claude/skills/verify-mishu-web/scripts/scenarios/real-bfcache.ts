import { startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const TRACK_STREAMS = `(() => {
  const Native = window.EventSource
  window.__streams = []
  window.EventSource = class extends Native {
    constructor(...args) {
      super(...args)
      window.__streams.push(this)
    }
  }
})()`
const OPEN_STREAMS = 'window.__streams.filter((s) => s.readyState !== 2).length'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-bfcache needs a real-server run: launch with MISHU_VERIFY_MODE=real or built')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'pong', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"', 15000)

  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: TRACK_STREAMS })
  await page.reload()
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"', 15000)
  check('an open session holds one event stream', (await page.eval<number>(OPEN_STREAMS)) === 1)

  await page.eval('window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))')
  check('pagehide closes the event stream', (await page.eval<number>(OPEN_STREAMS)) === 0)

  await page.eval('window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))')
  await page.waitFor(`${OPEN_STREAMS} === 1 && document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"`, 15000)
  check('a persisted pageshow reopens one stream', (await page.eval<number>('window.__streams.length')) === 2 && (await page.eval<number>(OPEN_STREAMS)) === 1)
  check('the replay after the reopen shows the transcript once', (await page.count('[data-testid="user-bubble"]')) === 1 && (await page.count('[data-testid="assistant-text"]')) === 1)
  await shot('after-pageshow')
}
