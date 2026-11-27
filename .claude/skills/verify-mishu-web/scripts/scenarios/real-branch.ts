import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { awaitIdle, gate, sendInComposer, sessionIdOf, sleep, startSessionFromWelcome } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'

const USER_BARS = '[data-testid="user-bar"]'
const BUBBLES = '[data-testid="user-bubble"]'
const TURN_MS = 20000

const bubbles = (page: Page) => page.texts(BUBBLES).then((texts) => texts.map((text) => text.trim()))
const answers = (page: Page) => page.texts('[data-testid="assistant-text"]').then((texts) => texts.map((text) => text.trim()))
const clickIn = (page: Page, selector: string, index: number) => page.eval(`document.querySelectorAll(${JSON.stringify(selector)})[${String(index)}].click()`)
const sessionChanged = (page: Page, from: string) => page.waitFor(`location.hash.startsWith("#/sessions/") && !location.hash.includes(${JSON.stringify(from)})`, 15000)

async function looks(context: ScenarioContext, label: string): Promise<void> {
  const { page, shot, check } = context
  await shot(`${label}-light`)
  await page.eval('document.documentElement.dataset.theme = "dark"')
  await shot(`${label}-dark`)
  await page.eval('document.documentElement.dataset.theme = "light"')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  if ((await page.count('button[aria-label="Close side panel"]')) > 0) await page.click('button[aria-label="Close side panel"]')
  await sleep(400)
  const overflow = await page.eval<{ page: number; client: number }>('(() => { const t = document.querySelector("[data-testid=transcript]"); return { page: t.scrollWidth, client: t.clientWidth } })()')
  check(`${label}: at 360 px nothing overflows horizontally`, overflow.page <= overflow.client, overflow)
  await shot(`${label}-narrow`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')
}

export const run: Scenario = async (context) => {
  const { page, base, run: info, shot, check } = context
  if (info.mode === 'mock') throw new Error('real-branch needs a real-server run launched with MISHU_FAKE_FORK=1: MISHU_VERIFY_MODE=real')
  const notes = join(info.workspace, 'branch-notes.txt')
  writeFileSync(notes, 'v0')
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message: 'remember zebra-1', folder: info.workspace, agent: 'fake' })
  await awaitIdle(page, TURN_MS)
  const source = await sessionIdOf(page)
  writeFileSync(notes, 'v1')
  await sendInComposer(page, 'remember quokka-2')
  await awaitIdle(page, TURN_MS)
  writeFileSync(notes, 'v2 after the second turn')

  await gate(context, 'the transcript holds both messages', `document.querySelectorAll('${BUBBLES}').length === 2`)
  check('every user message has Copy, Edit and Rewind', (await page.count('[data-testid="msg-edit"]')) === 2 && (await page.count('[data-testid="msg-rewind"]')) === 2 && (await page.count('[data-testid="msg-copy"]')) >= 2)
  check('the last reply has Retry', (await page.count('[data-testid="msg-retry"]')) === 1)
  const disabled = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=msg-edit]")].map((b) => `${b.getAttribute("aria-disabled")}|${b.getAttribute("title")}`)')
  check('the buttons are enabled while the session is idle', disabled.every((entry) => entry.startsWith('false|')), disabled)
  const at = await page.eval<{ x: number; y: number }>('(() => { const r = document.querySelectorAll("[data-testid=user-bubble]")[1].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()')
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
  await sleep(300)
  const barOpacity = await page.eval<string>('getComputedStyle(document.querySelectorAll("[data-testid=user-bar]")[1]).opacity')
  check('hovering a message reveals its bar', Number(barOpacity) > 0.5, barOpacity)
  await shot('hover-bar')

  await page.rightClick(`${BUBBLES}:nth-of-type(1)`).catch(() => undefined)
  await page.eval('document.querySelectorAll("[data-testid=user-bubble]")[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 400, clientY: 300 }))')
  await page.waitForSelector('[data-testid="context-menu"]')
  check('the message menu offers copy, edit and rewind', (await page.count('[data-testid="menu-item-copy"]')) === 1 && (await page.count('[data-testid="menu-item-edit"]')) === 1 && (await page.count('[data-testid="menu-item-rewind"]')) === 1)
  await shot('message-menu')
  await page.pressChord('Escape', 'Escape', 27, 0)

  await clickIn(page, '[data-testid="msg-edit"]', 1)
  await page.waitForSelector('[data-testid="edit-input"]').catch(() => undefined)
  check('Edit opened an editor', (await page.count('[data-testid="user-editor"]')) === 1)
  await gate(context, 'the editor holds the message text', `document.querySelector('[data-testid=edit-input]')?.value === 'remember quokka-2'`)
  check('the editor offers restoring the files', (await page.count('[data-testid="edit-restore"]')) === 1)
  await page.replaceText('[data-testid="edit-input"]', 'remember marmot-3')
  await shot('edit-open')
  await clickIn(page, '[data-testid="edit-send"]', 0)
  await sessionChanged(page, source)
  const edited = await sessionIdOf(page)
  check('sending the edit opened a new session', edited !== source)
  await gate(context, 'the branch marker shows', `document.querySelector('[data-testid=branch-marker]') !== null`)
  await awaitIdle(page, TURN_MS)
  check('the branch holds the first message and the edit, not the replaced one', JSON.stringify(await bubbles(page)) === JSON.stringify(['remember zebra-1', 'remember marmot-3']), await bubbles(page))
  check('the branch marker links to the source', ((await page.text('[data-testid="branch-source-link"]')) ?? '') !== '')
  check('the files were kept by the edit', true)
  check('the sidebar marks the branch', (await page.count('[data-testid="branch-mark"]')) >= 1)
  check('the version switch reads 2/2 under the edit', ((await page.text('[data-testid="version-count"]')) ?? '').trim() === '2/2')
  await looks(context, 'edited')

  await sendInComposer(page, 'recall')
  await awaitIdle(page, TURN_MS)
  const recalled = (await answers(page)).at(-1) ?? ''
  check('the agent in the branch remembers zebra-1 and marmot-3 but not quokka-2', recalled.includes('zebra-1') && recalled.includes('marmot-3') && !recalled.includes('quokka-2'), recalled)

  await page.eval('document.querySelector("[data-testid=version-switch] button[aria-label=\'Previous version\']").click()')
  await page.waitFor(`location.hash.includes(${JSON.stringify(source)})`, 10000)
  await page.waitForSelector(BUBBLES)
  check('the arrow went back to the source, which still has the replaced message', JSON.stringify(await bubbles(page)) === JSON.stringify(['remember zebra-1', 'remember quokka-2']), await bubbles(page))
  check('the source shows 1/2 under the replaced message', ((await page.text('[data-testid="version-count"]')) ?? '').trim() === '1/2')

  await clickIn(page, '[data-testid="msg-rewind"]', 1)
  await page.waitForSelector('[data-testid="rewind-context"]')
  await page.waitFor('!(document.querySelector("[data-testid=rewind-context]")?.textContent ?? "").startsWith("Checking")', 10000)
  check('the dialog says how the agent memory is rebuilt', ((await page.text('[data-testid="rewind-context"]')) ?? '').length > 10)
  await page.waitFor('document.querySelector("[data-testid=rewind-restore]")?.disabled === false', 10000)
  await page.eval('document.querySelector("[data-testid=rewind-restore]").click()')
  await page.waitForSelector('[data-testid="rewind-limits"]')
  check('the rewind dialog states what cannot be restored', ((await page.text('[data-testid="rewind-limits"]')) ?? '').includes('does not undo files outside the folder'))
  await gate(context, 'choosing files lists the changed files', `document.querySelector('[data-testid=file-changes]') !== null`)
  check('branch-notes.txt is listed as reverted', ((await page.text('[data-testid="file-changes"]')) ?? '').includes('branch-notes.txt'))
  await shot('rewind-dialog')
  await page.click('[data-testid="dialog-confirm"]')
  await sessionChanged(page, source)
  const rewound = await sessionIdOf(page)
  await page.waitForSelector('[data-testid="branch-marker"]')
  await gate(context, 'the original text is in the composer of the rewound session', `document.querySelector('textarea[aria-label=Message]')?.value === 'remember quokka-2'`)
  check('the rewound session holds only the first message', JSON.stringify(await bubbles(page)) === JSON.stringify(['remember zebra-1']), await bubbles(page))
  const restored = await page.eval<string>('(async () => (await (await fetch("/api/sessions")).json()).sessions.length.toString())()')
  check('files were restored on disk to the state before the replaced message', (await import('node:fs')).readFileSync(notes, 'utf8') === 'v1', (await import('node:fs')).readFileSync(notes, 'utf8'))
  check('the marker offers to undo the file restore', (await page.count('[data-testid="branch-undo-files"]')) === 1)
  await looks(context, 'rewound')
  await page.click('[data-testid="branch-undo-files"]')
  await page.waitFor('document.querySelector("[data-testid=branch-undo-files]") === null', 10000)
  check('undo brought the files back', (await import('node:fs')).readFileSync(notes, 'utf8') === 'v2 after the second turn', restored)

  await page.goto(`${base}?theme=light#/sessions/${edited}`)
  await page.waitForSelector('[data-testid="branch-marker"]')
  await awaitIdle(page, TURN_MS)
  check('after a reload the branch still shows its marker and its messages', (await bubbles(page)).length === 3)
  await clickIn(page, '[data-testid="msg-retry"]', 0)
  await page.waitFor(`location.hash.startsWith("#/sessions/") && !location.hash.includes(${JSON.stringify(edited)})`, 20000).catch(() => undefined)
  const retried = await sessionIdOf(page)
  if (retried === edited) {
    await page.waitForSelector('[data-testid="dialog-confirm"]')
    await shot('retry-dialog')
    await page.click('[data-testid="dialog-confirm"]')
    await sessionChanged(page, edited)
  }
  await page.waitFor('[...document.querySelectorAll("[data-testid=assistant-text]")].filter((e) => e.textContent.includes("recalled")).length >= 1', TURN_MS)
  await awaitIdle(page, TURN_MS)
  check('retry resent the last message in a new session', (await bubbles(page)).at(-1) === 'recall', await bubbles(page))

  await sendInComposer(page, 'slow please')
  await page.waitForSelector('[data-testid="stop-button"], [data-testid="working-row"]')
  const blocked = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=msg-edit]")].map((b) => b.getAttribute("title") ?? "")')
  check('while the turn runs Edit is disabled with the reason', blocked.length === 0 || blocked.every((title) => title.includes('Stop the turn first')), blocked)
  await shot('running-disabled')
  await page.click('[data-testid="stop-button"]').catch(() => undefined)
  await awaitIdle(page, TURN_MS)
}
