import { startSessionFromWelcome } from '../scenario.ts'
import type { RunInfo, Scenario } from '../scenario.ts'

export const chrome = { backForwardCache: true }

export const skip = (info: RunInfo): string | undefined => (info.mode === 'real' ? 'real-bfcache counts event streams and needs the built app: StrictMode opens a second app stream in the dev server. Launch with MISHU_VERIFY_MODE=built.' : undefined)

const TRACK_PAGE = `(() => {
  const Native = window.EventSource
  window.__streams = []
  window.__pageshows = []
  window.EventSource = class extends Native {
    constructor(...args) {
      super(...args)
      window.__streams.push(this)
    }
  }
  window.addEventListener('pageshow', (event) => window.__pageshows.push(event.persisted))
})()`
const SESSION_STREAMS = 'window.__streams.filter((s) => s.url.includes("/api/sessions/"))'
const APP_STREAMS = 'window.__streams.filter((s) => s.url.endsWith("/api/events"))'
const open = (list: string) => `${list}.filter((s) => s.readyState !== 2).length`
const OPEN_STREAMS = open(SESSION_STREAMS)
const READERS = 1
const OPEN_EVENT_SOURCES = 'window.__streams.filter((s) => s.readyState !== 2).length'
const PONG = 'document.querySelector("[data-testid=assistant-text]")?.textContent === "pong"'

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-bfcache needs a built run: launch with MISHU_VERIFY_MODE=built')
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: TRACK_PAGE })
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'pong', folder: info.workspace, agent: 'fake' })
  await page.waitFor(PONG, 15000)
  check('an open session holds one event stream, read by the shell, the transcript and the side panel together, and the page one app stream next to it, two EventSource connections in all', (await page.eval<number>(OPEN_STREAMS)) === READERS && (await page.eval<number>(open(APP_STREAMS))) === 1 && (await page.eval<number>(OPEN_EVENT_SOURCES)) === 2)
  await page.eval('window.__sameDocument = true')

  await page.goto(`${base}api/agents`)
  await page.goBack()
  await page.waitFor('!location.pathname.startsWith("/api/") && document.readyState === "complete"', 15000)

  const notUsed = page.events.filter((event) => event.method === 'Page.backForwardCacheNotUsed')
  check('Chrome restored the page from the back/forward cache', notUsed.length === 0, notUsed)
  check('the restored page is the same document', await page.eval<boolean>('window.__sameDocument === true'))
  const pageshows = await page.eval<boolean[]>('window.__pageshows')
  check('the restore is a persisted pageshow', pageshows.length === 2 && pageshows[0] === false && pageshows[1] === true, pageshows)
  await page.waitFor(`${OPEN_STREAMS} === ${String(READERS)} && ${PONG}`, 15000)
  check('leaving closed the first streams and the restore opened new ones', (await page.eval<number>(`${SESSION_STREAMS}.length`)) === 2 * READERS && (await page.eval<boolean>(`${SESSION_STREAMS}.slice(0, ${String(READERS)}).every((s) => s.readyState === 2)`)))
  await page.waitFor(`${open(APP_STREAMS)} === 1`, 15000)
  check('the app stream did the same: the first one closed on leaving, one open again after the restore', (await page.eval<number>(`${APP_STREAMS}.length`)) === 2 && (await page.eval<number>(`${APP_STREAMS}[0].readyState`)) === 2)
  check('the replay after the reopen shows the transcript once', (await page.count('[data-testid="user-bubble"]')) === 1 && (await page.count('[data-testid="assistant-text"]')) === 1)
  await shot('after-restore')
}
