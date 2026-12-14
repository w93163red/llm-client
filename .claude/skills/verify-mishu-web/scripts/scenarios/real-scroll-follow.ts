import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { awaitIdle, parentRow, sendInComposer, sleep, startFakeSession } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const META = 4
const TRANSCRIPT = '[data-testid="transcript"]'
const JUMP = '[data-testid="jump-to-latest"]'
const PALETTE = '[data-testid="search-palette"]'
const RESULT = '[data-testid="search-result"]'
const FOLLOW_UPS = 5
const TURN_MS = 20000
const SETTLE_MS = 400
const AT_BOTTOM_PX = 2
const IMAGE_DELAY_MS = 1200
const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '.repeat(9)
const PARAGRAPH = 'The quick brown fox jumps over the lazy dog while the agent keeps on writing its answer. '.repeat(5)
const IMAGE_FILE = 'apps/shell/assets/linux/mishu-512.png'

const gap = (page: Page) => page.eval<number>(`(() => { const e = document.querySelector(${JSON.stringify(TRANSCRIPT)}); return e.scrollHeight - e.scrollTop - e.clientHeight })()`)
const top = (page: Page) => page.eval<number>(`document.querySelector(${JSON.stringify(TRANSCRIPT)}).scrollTop`)
const jumpShown = async (page: Page) => (await page.count(JUMP)) > 0

async function fill(page: Page, rounds: number): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await sendInComposer(page, `${FILLER}${String(i)}`)
    await awaitIdle(page, TURN_MS)
  }
  await sleep(SETTLE_MS)
}

async function scrollUp(page: Page, by: number): Promise<void> {
  await page.wheel(TRANSCRIPT, -by)
  await sleep(SETTLE_MS)
}

async function search(page: Page, query: string): Promise<void> {
  await page.pressChord('k', 'KeyK', 75, META)
  await page.waitForSelector(PALETTE)
  await page.type('[data-testid="search-input"]', query)
  await page.waitForSelector(RESULT, 10000)
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-scroll-follow needs a real or built run: the mock backend has no streaming agent')
  const tag = Date.now().toString(36)
  const png = readFileSync(join(info.repo, IMAGE_FILE)).toString('base64')
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*slow-image*' }] })
  page.onEvent('Fetch.requestPaused', (params) => {
    const { requestId } = params as { requestId: string }
    setTimeout(() => {
      void page.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: png })
    }, IMAGE_DELAY_MS)
  })

  const first = await startFakeSession({ page, base, run: info, message: `scroll follow quokka${tag} ${FILLER.trim()}` })
  await fill(page, FOLLOW_UPS)
  const overflow = await page.eval<number>(`document.querySelector(${JSON.stringify(TRANSCRIPT)}).scrollHeight / document.querySelector(${JSON.stringify(TRANSCRIPT)}).clientHeight`)
  check('the transcript is several screens tall', overflow > 2.5, overflow)
  check('a session started from the welcome screen ends at the bottom with no jump button', (await gap(page)) <= AT_BOTTOM_PX && !(await jumpShown(page)), { gap: await gap(page) })

  await page.reload()
  await page.waitFor(`document.querySelectorAll("[data-testid=assistant-text]").length === ${String(FOLLOW_UPS + 1)}`, 15000)
  await sleep(SETTLE_MS)
  check('reloading a session lands at the bottom', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))

  await scrollUp(page, 100000)
  check('scrolling to the top shows the jump button', (await top(page)) === 0 && (await jumpShown(page)), { top: await top(page) })
  await sendInComposer(page, `send from the top ${tag}`)
  await awaitIdle(page, TURN_MS)
  await sleep(SETTLE_MS)
  check('sending from the top scrolls to the end', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))
  check('and the jump button is gone', !(await jumpShown(page)))

  await scrollUp(page, 300)
  check('scrolling up by 300 px shows the jump button', await jumpShown(page), { gap: await gap(page) })
  await sendInComposer(page, `send from 300 px up ${tag}`)
  await awaitIdle(page, TURN_MS)
  await sleep(SETTLE_MS)
  check('sending from 300 px up scrolls to the end', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))

  await page.eval(`window.__worst = 0; (() => {
    const e = document.querySelector(${JSON.stringify(TRANSCRIPT)})
    window.__frames = { total: 0, off: 0 }
    window.__watch = new ResizeObserver(() => {
      const gap = e.scrollHeight - e.scrollTop - e.clientHeight
      window.__frames.total++
      if (gap > ${String(AT_BOTTOM_PX)}) window.__frames.off++
      window.__worst = Math.max(window.__worst, gap)
    })
    window.__watch.observe(e.firstElementChild)
  })()`)
  const body = [PARAGRAPH, PARAGRAPH, '$$\\int_0^1 x^2\\,dx = \\tfrac{1}{3}$$', PARAGRAPH, PARAGRAPH, PARAGRAPH, `![slow](/slow-image.png?n=${tag})`].join('\n\n')
  await sendInComposer(page, `stream-chunks 60 80 message\n${body}`)
  await page.waitFor('document.querySelector("[data-testid=working-row]") !== null', 5000)
  const lastAnswer = 'document.querySelectorAll("[data-testid=assistant-text]")[document.querySelectorAll("[data-testid=assistant-text]").length - 1]'
  await page.waitFor(`${lastAnswer}?.querySelector("img") != null`, 15000)
  check('the streamed reply holds an image that is still loading', await page.eval<boolean>(`!${lastAnswer}.querySelector("img").complete`))
  await awaitIdle(page, TURN_MS)
  check('the turn ends before the image has arrived', await page.eval<boolean>(`!${lastAnswer}.querySelector("img").complete`))
  await page.waitFor(`${lastAnswer}.querySelector("img").complete`, 5000)
  await sleep(SETTLE_MS)
  check('the reply rendered its math', await page.eval<boolean>(`${lastAnswer}.querySelector(".katex") !== null`))
  check('the 512 px image made the transcript taller and the view followed it', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))
  const worst = await page.eval<number>('window.__watch.disconnect(), window.__worst')
  check('after every layout change of the stream the view was at the end', worst <= AT_BOTTOM_PX, worst)
  const frames = await page.eval<{ total: number; off: number }>('window.__frames')
  check('and no frame of the stream was painted with the view off the end', frames.off === 0, frames)
  await shot('streamed-reply-with-image')

  await sendInComposer(page, `stream-chunks 30 100 message\n${[PARAGRAPH, PARAGRAPH, PARAGRAPH, PARAGRAPH].join('\n\n')}`)
  await page.waitFor(`${lastAnswer}?.textContent.length > 120`, 8000)
  await scrollUp(page, 500)
  const held = await top(page)
  check('scrolling up while the reply streams shows the jump button', await jumpShown(page))
  check('and the reply is still streaming', (await page.count('[data-testid="working-row"]')) > 0)
  await sleep(1200)
  check('the view stays where the user left it while text keeps arriving', Math.abs((await top(page)) - held) <= 1, { held, now: await top(page) })
  await shot('scrolled-up-during-stream')
  await awaitIdle(page, TURN_MS)
  await sleep(SETTLE_MS)
  check('and after the reply ends', Math.abs((await top(page)) - held) <= 1 && (await gap(page)) > 100, { held, now: await top(page), gap: await gap(page) })

  await page.click(JUMP)
  await sleep(SETTLE_MS)
  check('the jump button scrolls to the end and hides', (await gap(page)) <= AT_BOTTOM_PX && !(await jumpShown(page)), { gap: await gap(page) })
  await sendInComposer(page, 'slow')
  await awaitIdle(page, TURN_MS)
  await sleep(SETTLE_MS)
  check('after the jump the next reply is followed to the end', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))

  const second = await startFakeSession({ page, base, run: info, message: `scroll follow second ${tag} ${FILLER.trim()}` })
  await fill(page, FOLLOW_UPS)
  await scrollUp(page, 100000)
  check('the second session is scrolled to its top', (await top(page)) === 0)
  await page.click(parentRow(first.id))
  await page.waitFor(`decodeURIComponent(location.hash.slice("#/sessions/".length)) === ${JSON.stringify(first.id)}`, 5000)
  await page.waitFor(`document.querySelector(${JSON.stringify(TRANSCRIPT)}).textContent.includes("scroll follow quokka${tag}")`, 10000)
  await sleep(SETTLE_MS)
  check('opening a session that was left at the end lands at the end, whatever the session before it showed', (await gap(page)) <= AT_BOTTOM_PX && !(await jumpShown(page)), { gap: await gap(page) })
  await page.click(parentRow(second.id))
  await page.waitFor(`decodeURIComponent(location.hash.slice("#/sessions/".length)) === ${JSON.stringify(second.id)}`, 5000)
  await page.waitFor(`document.querySelector(${JSON.stringify(TRANSCRIPT)}).textContent.includes("scroll follow second ${tag}")`, 10000)
  await sleep(SETTLE_MS)
  check('the way back restores the top where the second session was left, with the jump button', (await top(page)) === 0 && (await jumpShown(page)), { top: await top(page) })
  await search(page, `quokka${tag}`)
  const anchor = await page.eval<string>(`document.querySelector(${JSON.stringify(RESULT)}).dataset.anchor`)
  await page.pressEnter()
  await page.waitFor(`document.querySelector(${JSON.stringify(PALETTE)}) === null`)
  await page.waitFor(`(() => {
    const target = document.querySelector('[data-anchor=${JSON.stringify(anchor)}]')
    if (target === null) return false
    const box = document.querySelector(${JSON.stringify(TRANSCRIPT)}).getBoundingClientRect()
    const at = target.getBoundingClientRect()
    return at.top >= box.top && at.bottom <= box.bottom
  })()`, 5000)
  await sleep(SETTLE_MS)
  check('a search jump from another session lands on the matched message, away from the end, with the jump button', (await gap(page)) > 200 && (await jumpShown(page)), { gap: await gap(page) })
  await sendInComposer(page, `send after a search jump ${tag}`)
  await awaitIdle(page, TURN_MS)
  await sleep(SETTLE_MS)
  check('sending after a search jump scrolls to the end', (await gap(page)) <= AT_BOTTOM_PX, await gap(page))

  await page.send('Fetch.disable')
}
