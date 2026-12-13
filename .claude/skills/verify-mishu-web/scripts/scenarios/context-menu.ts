import { gate, mockUrl, sleep } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const ROW = (id: string) => `[data-testid="session-row"][data-session-id="${id}"]`
const MENU = '[data-testid="context-menu"]'
const ITEM = (id: string) => `[data-testid="menu-item-${id}"]`
const SHIFT = 8

const LOGGER = `(() => {
  window.__contextmenu = []
  window.addEventListener('contextmenu', (event) => {
    const target = event.target instanceof Element ? (event.target.closest('[data-testid]')?.getAttribute('data-testid') ?? event.target.tagName.toLowerCase()) : ''
    setTimeout(() => { window.__contextmenu.push({ target, prevented: event.defaultPrevented }) }, 0)
  }, true)
})()`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  if (info.mode !== 'mock') throw new Error('context-menu drives the mock backend: launch with the default MISHU_VERIFY_MODE')
  const step = { page, check }
  const menuItems = () => page.eval<string[]>(`[...document.querySelector('${MENU}').querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)`)
  const logged = async (action: () => Promise<void>): Promise<{ target: string; prevented: boolean }> => {
    const before = await page.eval<number>('window.__contextmenu.length')
    await action()
    await page.waitFor(`window.__contextmenu.length > ${String(before)}`)
    return page.eval<{ target: string; prevented: boolean }>('window.__contextmenu.at(-1)')
  }
  const closeMenu = async () => {
    await page.pressChord('Escape', 'Escape', 27, 0)
    await gate(step, 'Escape closes the menu', `document.querySelector('${MENU}') === null`)
  }

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-vitest'))
  await page.eval(LOGGER)
  await page.waitForSelector(ROW('s-jitter'))

  const onRow = await logged(() => page.rightClick(`${ROW('s-jitter')} button`))
  await gate(step, 'a right click on a session row opens our menu', `document.querySelector('${MENU}') !== null`)
  check('the browser menu is cancelled on the row (defaultPrevented)', onRow.prevented, onRow)
  const items = await menuItems()
  check('the row menu lists Open, Rename, copy, Stop, Ask and Delete', JSON.stringify(items) === JSON.stringify(['Open', 'Rename…', 'Copy session ID', 'Copy working folder', 'Stop the running turn', 'Ask another agent…', 'Delete…']), items)
  check('Stop is disabled with a reason while nothing runs', await page.eval<boolean>(`document.querySelector('${ITEM('stop')}').getAttribute('aria-disabled') === 'true' && document.querySelector('${ITEM('stop')}').title === 'Nothing is running in this session'`))
  await shot('row-menu-light')
  await closeMenu()

  const inComposer = await logged(() => page.rightClick('textarea[aria-label="Message"]'))
  await sleep(250)
  check('the composer keeps the browser menu (not cancelled) and we open none', !inComposer.prevented && (await page.count(MENU)) === 0, inComposer)

  const onBlank = await logged(() => page.rightClick('main header', { dx: 120, dy: 0 }))
  await sleep(250)
  check('blank space cancels the browser menu and opens none', onBlank.prevented && (await page.count(MENU)) === 0, onBlank)

  await page.eval(`document.querySelector('${ROW('s-jitter')} button').focus()`)
  await page.pressChord('F10', 'F10', 121, SHIFT)
  await gate(step, 'Shift+F10 on a focused row opens the menu with the first item focused', `document.querySelector('${MENU}') !== null && document.activeElement === document.querySelector('${ITEM('open')}')`)
  await page.pressChord('ArrowDown', 'ArrowDown', 40, 0)
  check('ArrowDown moves to Rename', await page.eval<boolean>(`document.activeElement === document.querySelector('${ITEM('rename')}')`))
  await page.pressChord('Escape', 'Escape', 27, 0)
  check('Escape returns focus to the row button', await page.eval<boolean>(`document.activeElement === document.querySelector('${ROW('s-jitter')} button')`))
  await page.pressChord('ContextMenu', 'ContextMenu', 93, 0)
  await gate(step, 'the menu key opens it too', `document.querySelector('${MENU}') !== null`)
  await page.pressChord('Tab', 'Tab', 9, 0)
  check('Tab closes the menu and focus goes back to the row, not behind the menu', (await page.count(MENU)) === 0 && (await page.eval<boolean>(`document.activeElement === document.querySelector('${ROW('s-jitter')} button')`)))

  await page.pressChord('ContextMenu', 'ContextMenu', 93, 0)
  await page.pressChord('ArrowDown', 'ArrowDown', 40, 0)
  await page.pressChord('Enter', 'Enter', 13, 0)
  await gate(step, 'Rename opens a dialog focused on the name', `document.activeElement === document.querySelector('[data-testid="rename-input"]')`)
  await page.send('Input.insertText', { text: 'Jitter, renamed by menu' })
  await shot('rename-dialog-light')
  await page.pressEnter()
  await gate(step, 'the row shows the new name', `document.querySelector('${ROW('s-jitter')}')?.textContent.includes('Jitter, renamed by menu')`)
  check('the rename dialog is gone and focus is back on the row button', (await page.count('[data-testid="rename-dialog"]')) === 0 && (await page.eval<boolean>(`document.activeElement === document.querySelector('${ROW('s-jitter')} button')`)))

  await page.rightClick(`${ROW('s-fix-flaky')} button`)
  await page.waitForSelector(MENU)
  const kids = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('${ITEM('children')}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: kids.x, y: kids.y })
  await gate(step, 'a parent session lists its sub-sessions in a submenu', `document.querySelectorAll('${MENU}').length === 2`)
  check('the submenu names the three children', JSON.stringify(await page.eval<string[]>(`[...document.querySelectorAll('${MENU}')[1].querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)`)) === JSON.stringify(['Review the retry patch', 'Find other real-timer tests', 'Reproduce in the CI image']))
  await shot('submenu-light')
  await closeMenu()
  await page.pressChord('Escape', 'Escape', 27, 0)

  await page.goto(mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
  await page.eval(LOGGER)
  await page.waitForSelector('[data-testid="panel-tab-tasks"]')
  await page.click('[data-testid="panel-tab-tasks"]')
  await page.waitForSelector('[data-testid="task-row"][data-session-id="s-timers"]')
  await page.rightClick('[data-testid="task-row"][data-session-id="s-timers"]')
  await gate(step, 'a sub-session in the Tasks tab opens the session menu', `document.querySelector('${ITEM('open-parent')}') !== null && document.querySelector('${ITEM('message-session')}') !== null`)
  await shot('subsession-menu-light')
  await page.click(ITEM('message-session'))
  await gate(step, 'Send message names the parent as the sender and the sub-session as the receiver', `document.querySelector('[data-testid="message-dialog"]')?.textContent.includes('Sent from "Fix flaky retry test"') && document.querySelector('[data-testid="message-to"]').value === 's-timers'`)
  await page.type('[data-testid="message-text"]', 'please also check pool.test.ts')
  await shot('message-dialog-light')
  await page.click('[data-testid="dialog-confirm"]')
  await gate(step, 'the Messages tab shows the sent message', `[...document.querySelectorAll('[data-testid="message-row"]')].some((row) => row.textContent.includes('please also check pool.test.ts'))`, 6000)
  await shot('messages-tab-light')

  await page.waitForSelector('[data-testid="assistant-text"]')
  const onMessage = await logged(() => page.rightClick('[data-testid="assistant-text"]'))
  await gate(step, 'a right click on an assistant message opens the message menu', `document.querySelector('${ITEM('copy')}') !== null && document.querySelector('${ITEM('quote')}') !== null && document.querySelector('${ITEM('ask')}') !== null`)
  check('the message menu cancels the browser menu', onMessage.prevented, onMessage)
  await shot('message-menu-light')
  await page.click(ITEM('quote'))
  await gate(step, 'Quote puts the message in the composer as a block quote', `document.querySelector('textarea[aria-label="Message"]').value.startsWith('> ')`)
  await page.rightClick('[data-testid="assistant-text"]')
  await page.waitForSelector(ITEM('ask'))
  await page.eval(`new Promise((resolve) => {
    const transcript = document.querySelector('[data-testid="transcript"]')
    transcript.addEventListener('scroll', resolve, { once: true })
    transcript.scrollTop = transcript.scrollTop > 0 ? 0 : 1
  })`)
  check('a scroll the user did not cause leaves the menu open', (await page.count(MENU)) === 1)
  await page.wheel('[data-testid="composer"]', 120)
  await gate(step, 'a turn of the wheel outside the menu closes it', `document.querySelector('${MENU}') === null`)
  await page.rightClick('[data-testid="assistant-text"]')
  await page.waitForSelector(ITEM('ask'))
  await page.click(ITEM('ask'))
  await gate(step, 'Ask another agent opens a dialog with the message as context and Codex chosen', `document.querySelector('[data-testid="ask-prompt"]')?.value.startsWith('Context, a message from the session "Fix flaky retry test":') && document.querySelector('[data-testid="ask-agent"]').value === 'codex'`)
  await shot('ask-dialog-light')
  await page.send('Input.insertText', { text: 'Review this.' })
  await page.click('[data-testid="dialog-confirm"]')
  await gate(step, 'the Tasks tab shows a fourth sub-session', `document.querySelectorAll('[data-testid="task-row"]').length === 4`, 6000)
  await shot('tasks-tab-after-ask-light')

  const view = await page.eval<{ w: number; h: number }>('({ w: innerWidth, h: innerHeight })')
  await page.rightClickAt(view.w - 6, view.h - 6)
  await sleep(150)
  await page.rightClick('[data-testid="assistant-text"]', { dx: 0, dy: 0 })
  await page.waitForSelector(MENU)
  await page.eval(`(() => { const m = document.querySelector('${MENU}'); const r = m.getBoundingClientRect(); window.__fit = { right: r.right, bottom: r.bottom, left: r.left, top: r.top } })()`)
  check('a menu at the middle of the window sits inside the window', await page.eval<boolean>(`window.__fit.left >= 8 && window.__fit.top >= 8 && window.__fit.right <= innerWidth - 8 && window.__fit.bottom <= innerHeight - 8`))
  await closeMenu()
  await page.eval(`(() => { const b = document.querySelector('[data-testid="user-bubble"]'); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: innerWidth - 6, clientY: innerHeight - 6 })) })()`)
  await page.waitForSelector(MENU)
  const flipped = await page.eval<{ right: number; bottom: number; flipX: string | null; flipY: string | null }>(`(() => { const m = document.querySelector('${MENU}'); const r = m.getBoundingClientRect(); return { right: r.right, bottom: r.bottom, flipX: m.getAttribute('data-flipped-x'), flipY: m.getAttribute('data-flipped-y') } })()`)
  check('a menu opened at the bottom right corner flips left and up and stays inside the window', flipped.flipX === 'true' && flipped.flipY === 'true' && flipped.right <= view.w - 8 && flipped.bottom <= view.h - 8, flipped)
  await closeMenu()

  await page.goto(mockUrl(base, '&theme=dark', '#/sessions/s-fix-flaky'))
  await page.waitForSelector('[data-testid="assistant-text"]')
  await page.rightClick('[data-testid="assistant-text"]')
  await page.waitForSelector(MENU)
  await shot('message-menu-dark')
  await closeMenu()
  await page.rightClick(`${ROW('s-fix-flaky')} button`)
  await page.waitForSelector(MENU)
  await shot('row-menu-dark')
  await closeMenu()
}
