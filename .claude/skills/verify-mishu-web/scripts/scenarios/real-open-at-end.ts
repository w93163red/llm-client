import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { awaitIdle, directive, parentRow, sendInComposer, sleep, startFakeSession } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const TRANSCRIPT = '[data-testid="transcript"]'
const JUMP = '[data-testid="jump-to-latest"]'
const AT_BOTTOM_PX = 2
const TOP_PX = 50
const SETTLE_MS = 400
const LATE_MS = 2200
const IMAGE_DELAY_MS = 1200
const TURN_MS = 20000
const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '.repeat(9)
const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const IMAGE_FILE = 'apps/shell/assets/linux/mishu-512.png'

const card = {
  messages: [{
    version: '1.0',
    createSurface: {
      surfaceId: 'late',
      catalogId: CATALOG,
      components: [
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['title', 'body'] },
        { id: 'title', component: 'Text', text: '**A surface from a lazy chunk**' },
        { id: 'body', component: 'Text', text: 'It renders after the transcript did, and makes it taller.' },
      ],
      dataModel: {},
    },
  }],
}

interface Frame {
  readonly at: number
  readonly shown: boolean
  readonly top: number
  readonly gap: number
  readonly anchors: number
  readonly first: string | null
  readonly offset: number
  readonly head: string | null
}

const SAMPLER = `(() => {
  const T = ${JSON.stringify(TRANSCRIPT)}
  const read = (kind) => {
    const e = document.querySelector(T)
    if (e === null) return
    const box = e.getBoundingClientRect()
    const anchors = [...e.querySelectorAll('[data-anchor]')]
    const first = anchors.find((a) => a.getBoundingClientRect().bottom > box.top + 1)
    window.__frames.push({ kind, at: Math.round(performance.now() - window.__t0), shown: getComputedStyle(e).opacity !== '0', top: Math.round(e.scrollTop), gap: Math.round(e.scrollHeight - e.scrollTop - e.clientHeight), anchors: anchors.length, first: first?.dataset.anchor ?? null, offset: first === undefined ? 0 : Math.round(first.getBoundingClientRect().top - box.top), head: anchors[0]?.dataset.anchor ?? null })
  }
  window.__frames = []
  window.__t0 = performance.now()
  window.__stop?.()
  let col = null
  let ro = null
  let live = true
  const tick = () => {
    if (!live) return
    read('raf')
    const e = document.querySelector(T)
    const next = e === null ? null : e.firstElementChild
    if (next !== col) {
      ro?.disconnect()
      col = next
      if (col !== null) {
        ro = new ResizeObserver(() => read('ro'))
        ro.observe(col)
        ro.observe(e)
      }
    }
    requestAnimationFrame(tick)
  }
  tick()
  window.__stop = () => { live = false; ro?.disconnect() }
})()`

const startSampling = (page: Page) => page.eval(SAMPLER)
const frames = async (page: Page, previous: string | null) => (await page.eval<(Frame & { kind: string })[]>('window.__frames')).filter((frame) => frame.shown && (previous === null || frame.head !== previous))
const head = (page: Page) => page.eval<string | null>(`document.querySelector(${JSON.stringify(`${TRANSCRIPT} [data-anchor]`)})?.dataset.anchor ?? null`)
const stopSampling = (page: Page) => page.eval('window.__stop?.()')
const gap = (page: Page) => page.eval<number>(`(() => { const e = document.querySelector(${JSON.stringify(TRANSCRIPT)}); return e.scrollHeight - e.scrollTop - e.clientHeight })()`)
const place = (page: Page) => page.eval<{ first: string; offset: number }>(`(() => {
  const e = document.querySelector(${JSON.stringify(TRANSCRIPT)})
  const box = e.getBoundingClientRect()
  const first = [...e.querySelectorAll('[data-anchor]')].find((a) => a.getBoundingClientRect().bottom > box.top + 1)
  return { first: first.dataset.anchor, offset: Math.round(first.getBoundingClientRect().top - box.top) }
})()`)
const jumpShown = async (page: Page) => (await page.count(JUMP)) > 0
const anchorCount = (page: Page) => page.eval<number>(`document.querySelectorAll(${JSON.stringify(`${TRANSCRIPT} [data-anchor]`)}).length`)
const sessionHash = (id: string) => `decodeURIComponent(location.hash.slice("#/sessions/".length)) === ${JSON.stringify(id)}`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-open-at-end needs a real or built run')
  const tag = Date.now().toString(36)
  const png = readFileSync(join(info.repo, IMAGE_FILE)).toString('base64')
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*slow-image*' }] })
  page.onEvent('Fetch.requestPaused', (params) => {
    const { requestId } = params as { requestId: string }
    setTimeout(() => {
      void page.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }, { name: 'Cache-Control', value: 'no-store' }], body: png })
    }, IMAGE_DELAY_MS)
  })

  const turn = async (text: string) => {
    await sendInComposer(page, text)
    await awaitIdle(page, TURN_MS)
  }

  const a = await startFakeSession({ page, base, run: info, message: `open at end alpha${tag} ${FILLER.trim()}` })
  await turn(`${FILLER}1`)
  await turn(directive('show_ui', card))
  await page.waitForSelector('[data-testid="a2ui-surface"]', 15000)
  await turn(`${FILLER}2`)
  await turn('run-work batch')
  await page.waitForSelector('[data-testid="work-group"] button[aria-expanded]', 15000).catch(() => undefined)
  await turn(`image ${tag} ![slow](/slow-image.png?n=${tag}a)`)
  await turn(`${FILLER}3`)
  await turn(`${FILLER}4`)
  const b = await startFakeSession({ page, base, run: info, message: `open at end beta${tag} ${FILLER.trim()}` })
  await turn(`${FILLER}1`)
  await turn(`${FILLER}2`)
  await turn(`${FILLER}3`)

  let leaving: string | null = null
  const open = async (id: string) => {
    leaving = await head(page)
    await startSampling(page)
    await page.click(parentRow(id))
    await page.waitFor(sessionHash(id), 5000)
    await page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(TRANSCRIPT)}); return e !== null && getComputedStyle(e).opacity !== '0' && e.querySelectorAll('[data-anchor]').length > 0 })()`, 15000)
  }
  const noTravel = async (label: string, target: 'end' | { first: string; offset: number }, finalAnchors: number, previous: string | null) => {
    await sleep(LATE_MS)
    const seen = await frames(page, previous)
    await stopSampling(page)
    const firstShown = seen.at(0)
    check(`${label}: the first painted frame already holds the whole session`, firstShown?.anchors === finalAnchors, { first: firstShown?.anchors, final: finalAnchors })
    if (target === 'end') {
      const off = seen.filter((frame) => frame.gap > AT_BOTTOM_PX && (frame.kind === 'ro' || frame === firstShown))
      check(`${label}: no painted frame is away from the end`, off.length === 0 && seen.length > 0, off.slice(0, 3))
      const top = seen.filter((frame) => frame.kind === 'ro' && frame.top < TOP_PX && frame.gap > 200)
      check(`${label}: no painted frame shows the top of the transcript`, top.length === 0, top.slice(0, 3))
    } else {
      const off = seen.filter((frame) => frame.kind === 'ro' && frame.first === target.first && Math.abs(frame.offset - target.offset) > AT_BOTTOM_PX)
      check(`${label}: every painted frame keeps the remembered message where the user left it`, off.length === 0 && seen.length > 0, { target, off: off.slice(0, 3) })
      check(`${label}: the first painted frame is on the remembered message`, firstShown?.first === target.first && Math.abs(firstShown.offset - target.offset) <= AT_BOTTOM_PX, { target, firstShown })
    }
  }

  await page.click(parentRow(a.id))
  await page.waitFor(sessionHash(a.id), 5000)
  await sleep(LATE_MS)
  const countA = await anchorCount(page)
  await page.click(parentRow(b.id))
  await page.waitFor(sessionHash(b.id), 5000)
  await sleep(LATE_MS)
  const countB = await anchorCount(page)
  check('both sessions are several screens tall', (await page.eval<number>(`document.querySelector(${JSON.stringify(TRANSCRIPT)}).scrollHeight / document.querySelector(${JSON.stringify(TRANSCRIPT)}).clientHeight`)) > 2.5)

  await page.click(parentRow(a.id))
  await page.waitFor(sessionHash(a.id), 5000)
  await sleep(LATE_MS)
  check('alpha, left at the end, is at the end', (await gap(page)) <= AT_BOTTOM_PX && !(await jumpShown(page)), await gap(page))

  await open(b.id)
  await noTravel('open beta from alpha (alpha at the end)', 'end', countB, leaving)
  check('beta ends at the end with no jump button', (await gap(page)) <= AT_BOTTOM_PX && !(await jumpShown(page)), await gap(page))

  await open(a.id)
  await noTravel('open alpha from beta (alpha was left at the end)', 'end', countA, leaving)
  check('alpha with its lazy surface, loaded work group and late image is at the end after 2 s', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))
  await shot('alpha-opened-at-end')

  await page.wheel(TRANSCRIPT, -900)
  await sleep(SETTLE_MS)
  const left = await place(page)
  check('alpha is scrolled up and shows the jump button', (await jumpShown(page)) && (await gap(page)) > 500, { gap: await gap(page) })
  await open(b.id)
  await noTravel('open beta from alpha (alpha scrolled up)', 'end', countB, leaving)
  await open(a.id)
  await noTravel('return to alpha, left scrolled up', left, countA, leaving)
  check('the jump button shows as usual after the restore', await jumpShown(page))
  await shot('alpha-restored-scrolled-up')

  await page.click(JUMP)
  await sleep(SETTLE_MS)
  check('the jump button takes alpha to the end', (await gap(page)) <= AT_BOTTOM_PX)

  await startSampling(page)
  await page.reload()
  await page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(TRANSCRIPT)}); return e !== null && getComputedStyle(e).opacity !== '0' && e.querySelectorAll('[data-anchor]').length > 0 })()`, 15000)
  await sleep(LATE_MS)
  check('reload lands at the end after the late content loaded', (await gap(page)) <= AT_BOTTOM_PX && !(await jumpShown(page)), await gap(page))
  await stopSampling(page)

  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  await page.click(JUMP).catch(() => undefined)
  await page.reload()
  await page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(TRANSCRIPT)}); return e !== null && getComputedStyle(e).opacity !== '0' && e.querySelectorAll('[data-anchor]').length > 0 })()`, 15000)
  await sleep(LATE_MS)
  check('a reload at 360 px lands at the end after the late content loaded', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(SETTLE_MS)
  const viaPlugins = async (label: string, target: 'end' | { first: string; offset: number }) => {
    await page.click('[data-testid="rail-plugins"]')
    await page.waitFor('document.querySelector("[data-testid=transcript]") === null', 5000)
    await startSampling(page)
    await page.click('[data-testid="rail-chat"]')
    await page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(TRANSCRIPT)}); return e !== null && getComputedStyle(e).opacity !== '0' && e.querySelectorAll('[data-anchor]').length > 0 })()`, 15000)
    await noTravel(label, target, countA, null)
  }
  await page.click(JUMP).catch(() => undefined)
  await sleep(SETTLE_MS)
  await viaPlugins('Plugins and back (at the end)', 'end')
  await page.wheel(TRANSCRIPT, -1200)
  await sleep(SETTLE_MS)
  await viaPlugins('Plugins and back (scrolled up)', await place(page))
}
