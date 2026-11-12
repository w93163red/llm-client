import { sendInComposer, startFakeSession } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const META = 4
const PALETTE = '[data-testid="search-palette"]'
const RESULT = '[data-testid="search-result"]'
const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '.repeat(9)

interface Landing {
  readonly hash: string
  readonly inView: boolean
  readonly notAtBottom: boolean
}

async function search(page: Page, query: string): Promise<void> {
  await page.pressChord('k', 'KeyK', 75, META)
  await page.waitForSelector(PALETTE)
  await page.type('[data-testid="search-input"]', query)
  await page.waitForSelector(RESULT, 10000)
}

async function landing(page: Page, anchor: string): Promise<Landing> {
  await page.waitFor(`document.querySelector('[data-anchor=${JSON.stringify(anchor)}]') !== null`, 10000)
  await page.waitFor(`(() => {
    const target = document.querySelector('[data-anchor=${JSON.stringify(anchor)}]')
    const box = document.querySelector('[data-testid=transcript]').getBoundingClientRect()
    const at = target.getBoundingClientRect()
    return at.top >= box.top && at.bottom <= box.bottom
  })()`, 5000)
  return page.eval<Landing>(`(() => {
    const scroller = document.querySelector('[data-testid=transcript]')
    const target = document.querySelector('[data-anchor=${JSON.stringify(anchor)}]')
    const box = scroller.getBoundingClientRect()
    const at = target.getBoundingClientRect()
    return {
      hash: decodeURIComponent(location.hash.slice('#/sessions/'.length)),
      inView: at.top >= box.top && at.bottom <= box.bottom,
      notAtBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 200,
    }
  })()`)
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('real-search needs a real or built run: the mock backend has its own search')
  const tag = Date.now().toString(36)
  const english = `quokka${tag}`
  const chinese = '登录'
  const longChinese = '登录页'

  const first = await startFakeSession({ page, base, run: info, message: `remember the ${english} deploy` })
  for (let i = 0; i < 6; i++) {
    await sendInComposer(page, `${FILLER}${String(i)}`)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', 15000)
  }
  const second = await startFakeSession({ page, base, run: info, message: `修复${longChinese}面的崩溃问题 ${tag}` })
  for (let i = 0; i < 6; i++) {
    await sendInComposer(page, `${FILLER}${String(i)}`)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', 15000)
  }
  check('the Chinese session is the open one', second.id !== first.id && (await page.eval<string>('decodeURIComponent(location.hash.slice("#/sessions/".length))')) === second.id)

  await page.click('[data-testid="rail-search"]')
  await page.waitForSelector(PALETTE)
  check('the rail Search button opens the palette', true)
  await page.pressChord('Escape', 'Escape', 27, 0)
  await page.waitFor(`document.querySelector(${JSON.stringify(PALETTE)}) === null`)
  check('Escape closes the palette', true)

  await search(page, english)
  const found = await page.eval<{ sessions: string[]; anchors: (string | null)[]; marked: string[] }>(`({
    sessions: [...document.querySelectorAll(${JSON.stringify(RESULT)})].map((row) => row.dataset.sessionId),
    anchors: [...document.querySelectorAll(${JSON.stringify(RESULT)})].map((row) => row.dataset.anchor ?? null),
    marked: [...document.querySelectorAll(${JSON.stringify(`${RESULT} mark`)})].map((mark) => mark.textContent),
  })`)
  check('the English marker finds only its session', found.sessions.length > 0 && found.sessions.every((id) => id === first.id), found.sessions)
  check('the match is marked and the result carries the event anchor', found.marked.includes(english) && (found.anchors[0] ?? '').startsWith('user:'), found)
  await shot('english-results')
  const anchor = found.anchors[0] ?? ''
  await page.pressEnter()
  await page.waitFor(`document.querySelector(${JSON.stringify(PALETTE)}) === null`)
  const english1 = await landing(page, anchor)
  check('Enter opens the English session', english1.hash === first.id, english1)
  check('the matched message is scrolled into view, not the bottom of the transcript', english1.inView && english1.notAtBottom, english1)
  await shot('english-landed')

  await search(page, chinese)
  const two = await page.eval<{ sessions: string[]; anchors: string[]; marked: string[] }>(`({
    sessions: [...document.querySelectorAll(${JSON.stringify(RESULT)})].map((row) => row.dataset.sessionId),
    anchors: [...document.querySelectorAll(${JSON.stringify(RESULT)})].map((row) => row.dataset.anchor),
    marked: [...document.querySelectorAll(${JSON.stringify(`${RESULT} mark`)})].map((mark) => mark.textContent),
  })`)
  check('a 2-character Chinese query finds the Chinese session', two.sessions.includes(second.id) && !two.sessions.includes(first.id), two.sessions)
  check('the 2-character match is marked', two.marked.every((text) => text === chinese) && two.marked.length > 0, two.marked)
  await shot('chinese-two-results')
  const chineseAnchor = two.anchors[two.sessions.indexOf(second.id)] ?? ''
  await page.eval(`document.querySelector(${JSON.stringify(`${RESULT}[data-session-id="${second.id}"]`)}).click()`)
  const chinese1 = await landing(page, chineseAnchor)
  check('clicking the result opens the Chinese session at its message', chinese1.hash === second.id && chinese1.inView && chinese1.notAtBottom, chinese1)

  await search(page, longChinese)
  const three = await page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(RESULT)})].map((row) => row.dataset.sessionId)`)
  check('a 3-character Chinese query finds the Chinese session', three.includes(second.id) && !three.includes(first.id), three)
  await page.pressChord('Escape', 'Escape', 27, 0)
}
