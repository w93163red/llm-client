import { awaitIdle, MESSAGE, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario } from '../scenario.ts'

const BUBBLES = 'document.querySelectorAll("[data-testid=user-bubble]").length'
const META = 4
const SHIFT = 8

const bubbles = (page: Page) => page.eval<number>(BUBBLES)
const value = (page: Page) => page.eval<string>(`document.querySelector(${JSON.stringify(MESSAGE)}).value`)
const title = (page: Page) => page.eval<string>('document.querySelector("[data-testid=send-button]").title')

async function enter(page: Page, modifiers = 0): Promise<void> {
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers, ...(modifiers === 0 || modifiers === SHIFT ? { text: '\r' } : {}) }
  await page.send('Input.dispatchKeyEvent', { type: modifiers === 0 || modifiers === SHIFT ? 'keyDown' : 'rawKeyDown', ...key })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}

async function chineseCandidate(page: Page, pinyin: string, hanzi: string): Promise<void> {
  await page.send('Input.imeSetComposition', { text: pinyin, selectionStart: pinyin.length, selectionEnd: pinyin.length })
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229 })
  await page.send('Input.insertText', { text: hanzi })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
}

const record = (page: Page) => page.eval(`(() => {
  const box = document.querySelector(${JSON.stringify(MESSAGE)})
  window.__keys = []
  for (const type of ['keydown', 'compositionstart', 'compositionupdate', 'compositionend']) {
    box.addEventListener(type, (e) => window.__keys.push(type === 'keydown' ? 'keydown:' + e.key + ':' + e.keyCode + ':' + e.isComposing : type))
  }
})()`)

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode === 'mock') throw new Error('send-key needs a real or built run: it sends through the fake agent')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'first', folder: info.workspace, agent: 'fake' })
  await page.waitFor('document.querySelector("[data-testid=assistant-text]")?.textContent === "echo: first"', 15000)
  await awaitIdle(page)
  const sessionHash = await page.eval<string>('location.hash')
  await page.eval('localStorage.removeItem("mishu.sendKey")')
  await page.reload()
  await page.waitForSelector(MESSAGE)
  await record(page)

  check('Enter mode is the default and the button names the key', (await title(page)) === 'Send (Enter)', await title(page))
  await page.type(MESSAGE, 'line one')
  await enter(page, SHIFT)
  check('Shift+Enter makes a new line and sends nothing', (await value(page)) === 'line one\n' && (await bubbles(page)) === 1, [await value(page), await bubbles(page)])
  await page.send('Input.insertText', { text: 'line two' })
  await enter(page)
  await page.waitFor(`${BUBBLES} === 2`, 5000)
  check('Enter sends the whole text, new line included', ((await page.texts('[data-testid=user-bubble]'))[1] ?? '').replace(/\s+/g, ' ') === 'line one line two', await page.texts('[data-testid=user-bubble]'))
  await awaitIdle(page, 15000)

  await page.eval(`window.__keys.length = 0`)
  await page.click(MESSAGE)
  await chineseCandidate(page, 'nihao', '你好')
  const chromeOrder = await page.eval<string[]>('window.__keys')
  check('Chrome order for a confirming Enter is keydown 229 while composing, then compositionend', JSON.stringify(chromeOrder.filter((e) => e !== 'compositionupdate')) === JSON.stringify(['compositionstart', 'keydown:Process:229:true', 'compositionend']), chromeOrder)
  check('the confirming Enter sends nothing and adds no new line', (await bubbles(page)) === 2 && (await value(page)) === '你好', [await bubbles(page), await value(page)])
  await sleep(50)
  await enter(page)
  await page.waitFor(`${BUBBLES} === 3`, 5000)
  check('the next Enter sends the confirmed text', ((await page.texts('[data-testid=user-bubble]'))[2] ?? '').includes('你好'), await page.texts('[data-testid=user-bubble]'))
  await awaitIdle(page, 15000)

  await page.goto(`${base}?theme=light#/settings/general`)
  await page.waitForSelector('[data-testid="general-settings"]')
  for (const theme of ['light', 'dark'] as const) {
    await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    await shot(`settings-general-enter-${theme}`)
  }
  await page.click('[role="radiogroup"][aria-label="Send key"] [role="radio"]:nth-child(2)')
  check('the setting is stored under mishu.sendKey', (await page.eval<string | null>('localStorage.getItem("mishu.sendKey")')) === 'modifier')
  for (const theme of ['light', 'dark'] as const) {
    await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    await shot(`settings-general-modifier-${theme}`)
  }

  await page.goto(`${base}?theme=light${sessionHash}`)
  await page.waitForSelector(MESSAGE)
  await record(page)
  check('⌘Enter mode names its key on the button', /^Send \((⌘Enter|Ctrl\+Enter)\)$/.test(await title(page)), await title(page))
  await page.type(MESSAGE, 'a')
  await enter(page)
  check('Enter makes a new line and sends nothing', (await value(page)) === 'a\n' && (await bubbles(page)) === 3, [await value(page), await bubbles(page)])
  await page.send('Input.insertText', { text: 'b' })
  await enter(page, META)
  await page.waitFor(`${BUBBLES} === 4`, 5000)
  check('⌘Enter sends', ((await page.texts('[data-testid=user-bubble]'))[3] ?? '').replace(/\s+/g, ' ') === 'a b', await page.texts('[data-testid=user-bubble]'))
  await awaitIdle(page, 15000)

  await page.click(MESSAGE)
  await chineseCandidate(page, 'zhongwen', '中文')
  check('the confirming Enter in ⌘Enter mode adds no new line and sends nothing', (await value(page)) === '中文' && (await bubbles(page)) === 4, [await value(page), await bubbles(page)])
  await sleep(50)
  await enter(page, META)
  await page.waitFor(`${BUBBLES} === 5`, 5000)
  check('the next ⌘Enter sends the confirmed text', ((await page.texts('[data-testid=user-bubble]'))[4] ?? '').includes('中文'), await page.texts('[data-testid=user-bubble]'))
  await awaitIdle(page, 15000)
  for (const theme of ['light', 'dark'] as const) {
    await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    await shot(`composer-modifier-${theme}`)
  }

  await page.goto(`${base}?theme=light#/new`)
  await page.waitForSelector('[data-testid="new-session"]')
  await page.waitFor('document.querySelector("[data-testid=session-settings]").textContent.trim() !== "No agent available"')
  await page.replaceText('input[aria-label="Folder"]', info.workspace)
  await page.type(MESSAGE, 'new one')
  await enter(page)
  await sleep(300)
  check('on the new-session screen Enter makes a new line and starts nothing in ⌘Enter mode', (await value(page)) === 'new one\n' && (await page.eval<string>('location.hash')).startsWith('#/new'), [await value(page), await page.eval<string>('location.hash')])
  await enter(page, META)
  await page.waitFor('location.hash.startsWith("#/sessions/")', 15000)
  check('⌘Enter starts the session', true)
  await page.eval('localStorage.removeItem("mishu.sendKey")')
}
