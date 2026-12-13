import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { awaitIdle, gate, pickWelcomeAgent, sendInComposer, sessionIdOf, sleep } from '../scenario.ts'
import type { Page } from '../cdp.ts'
import type { Scenario, ScenarioContext } from '../scenario.ts'
import { withOwnServer } from '../plugins.ts'

const DIALOG = '[data-testid="import-dialog"]'
const ROW = '[data-testid="import-row"]'
const BUBBLES = '[data-testid="user-bubble"]'
const row = (id: string) => `${ROW}[data-session="${id}"]`
const FILES_NOTE = 'Files changed before this point cannot be restored. You can still rewind the conversation to any earlier message.'
const BEFORE_IMPORT = 'This message is from before the session was imported. Mishu did not watch the files then, so only the conversation can be rewound.'
const CODE_WORD = 'PINEAPPLE-42'
const FIRST = `Remember: the code word is ${CODE_WORD}.`
const SECOND = 'list the files please'
const LONG_TITLE = 'Investigate why the nightly export job writes truncated files when the disk is almost full and the retry loop never backs off, then compare /var/exports/2026/11/nightly-customer-ledger-export-0001-partial-chunk-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.csv'
const TURN_MS = 20000
const HEIGHT = 900
const WIDTHS = [{ name: 'wide', width: 1100 }, { name: 'narrow', width: 360 }] as const
const THEMES = ['light', 'dark'] as const
const SEED = ['.claude', 'skills', 'verify-mishu-server', 'scripts', 'seed-external.sh']

type Check = ScenarioContext['check']

const texts = (page: Page, selector: string) => page.texts(selector).then((all) => all.map((text) => text.trim()))
const clickIn = (page: Page, selector: string, index: number) => page.eval(`document.querySelectorAll(${JSON.stringify(selector)})[${String(index)}].click()`)
const titlesInList = (page: Page) => page.eval<string[]>(`[...document.querySelectorAll('${ROW} [data-testid="import-title"]')].map((e) => e.textContent.trim())`)
const rowIds = (page: Page) => page.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(ROW)})].map((e) => e.dataset.session)`)
const apiSessions = (page: Page) => page.eval<{ id: string; title: string; imported?: { messages: number } }[]>('(async () => (await (await fetch("/api/sessions")).json()).sessions)()')
const fresh = async (page: Page, url: string) => {
  await page.goto('about:blank')
  await page.goto(url)
}

function seed(data: string, id: string, cwd: string, updatedAt: Date, turns: string[], extra: Record<string, string> = {}): void {
  const script = join(...[process.cwd(), ...SEED])
  const seeded = spawnSync(script, [id, cwd, updatedAt.toISOString(), ...turns], { encoding: 'utf8', env: { ...process.env, MISHU_VERIFY_DATA: data, ...extra } })
  if (seeded.status !== 0) throw new Error(`seed-external.sh ${id} failed: ${seeded.stderr}`)
}

const dialogProblems = `(() => {
  const dialog = document.querySelector('${DIALOG}')
  if (dialog === null) return ['the dialog is not open']
  const box = dialog.getBoundingClientRect()
  const view = document.documentElement.clientWidth
  const bad = []
  if (box.left < -0.5 || box.right > view + 0.5) bad.push('the dialog is outside the viewport: ' + box.left + ' to ' + box.right + ' of ' + view)
  if (dialog.scrollWidth > dialog.clientWidth + 1) bad.push('the dialog scrolls sideways: ' + dialog.scrollWidth + ' > ' + dialog.clientWidth)
  const list = dialog.querySelector('[data-testid="import-list"]')
  if (list !== null && list.scrollWidth > list.clientWidth + 1) bad.push('the list scrolls sideways: ' + list.scrollWidth + ' > ' + list.clientWidth)
  for (const el of dialog.querySelectorAll('*')) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    if (r.left < box.left - 0.5 || r.right > box.right + 0.5) bad.push((el.dataset.testid || el.tagName) + ' sticks out of the dialog: ' + r.left.toFixed(1) + ' to ' + r.right.toFixed(1) + ' of ' + box.left.toFixed(1) + ' to ' + box.right.toFixed(1))
  }
  const reach = (el) => {
    if (el === null) return 'missing'
    el.scrollIntoView({ block: 'nearest' })
    const r = el.getBoundingClientRect()
    if (r.left < 0 || r.right > view || r.top < 0 || r.bottom > window.innerHeight) return 'outside the window'
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return hit !== null && (hit === el || el.contains(hit)) ? '' : 'covered by ' + (hit === null ? 'nothing' : hit.tagName)
  }
  for (const [name, el] of [['Import or Open', dialog.querySelector('[data-testid="import-button"], [data-testid="import-open"]')], ['Close', dialog.querySelector('[data-testid="dialog-cancel"]')], ['search', dialog.querySelector('[data-testid="import-search"]')]]) {
    const why = reach(el)
    if (why !== '') bad.push('the ' + name + ' control is not reachable: ' + why)
  }
  return bad
})()`

const headerProblems = `(() => {
  const header = document.querySelector('header')
  if (header === null) return ['no header']
  const kids = [...header.children].map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0)
  const bad = []
  for (let i = 0; i < kids.length; i++) {
    for (let j = i + 1; j < kids.length; j++) {
      const a = kids[i].r
      const b = kids[j].r
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) bad.push('header items overlap: ' + (kids[i].el.dataset.testid || kids[i].el.tagName) + ' ' + a.left.toFixed(1) + ' to ' + a.right.toFixed(1) + ' and ' + (kids[j].el.dataset.testid || kids[j].el.tagName) + ' ' + b.left.toFixed(1) + ' to ' + b.right.toFixed(1))
    }
  }
  const crumbs = header.querySelector('[data-testid="header-crumbs"]')
  if (crumbs !== null) {
    const title = crumbs.querySelector('[data-testid="session-title"]')
    if (title !== null && title.getBoundingClientRect().right > crumbs.getBoundingClientRect().right + 0.5) bad.push('the title runs out of its crumbs instead of ending in an ellipsis')
  }
  return bad
})()`

const transcriptProblems = `(() => {
  const transcript = document.querySelector('[data-testid="transcript"]')
  if (transcript === null) return ['no transcript']
  const box = transcript.getBoundingClientRect()
  const bad = []
  if (transcript.scrollWidth > transcript.clientWidth + 1) bad.push('the transcript scrolls sideways: ' + transcript.scrollWidth + ' > ' + transcript.clientWidth)
  for (const el of transcript.querySelectorAll('[data-testid="imported-marker"], [data-testid="imported-marker"] *')) {
    const r = el.getBoundingClientRect()
    if (r.left < box.left - 0.5 || r.right > box.right + 0.5) bad.push((el.dataset.testid || el.tagName) + ' sticks out of the transcript: ' + r.left.toFixed(1) + ' to ' + r.right.toFixed(1))
  }
  return bad
})()`

async function setWidth(page: Page, width: number): Promise<void> {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(350)
}

async function inLayouts({ page, shot, check }: Pick<ScenarioContext, 'page' | 'shot' | 'check'>, label: string, problems: string, prepare?: () => Promise<void>, claim = 'nothing overflows sideways and the controls are reachable'): Promise<void> {
  for (const { name, width } of WIDTHS) {
    await setWidth(page, width)
    if (name === 'narrow') await prepare?.()
    const found: string[] = []
    for (const theme of THEMES) {
      await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
      await sleep(150)
      found.push(...(await page.eval<string[]>(problems)).map((problem) => `${theme}: ${problem}`))
      await shot(`${label.replaceAll(' ', '-')}-${name}-${theme}`)
    }
    check(`${label}: at ${String(width)} px ${claim}, in light and dark`, found.length === 0, found.slice(0, 4))
  }
  await page.eval('document.documentElement.dataset.theme = "light"')
  await setWidth(page, 1100)
}

async function hideSidebar(page: Page): Promise<void> {
  if ((await page.count('button[aria-label="Hide sidebar"]')) > 0) await page.click('button[aria-label="Hide sidebar"]')
  if ((await page.count('button[aria-label="Close side panel"]')) > 0) await page.click('button[aria-label="Close side panel"]')
  await sleep(400)
}

async function showSidebar(page: Page): Promise<void> {
  if ((await page.count('button[aria-label="Show sidebar"]')) > 0) await page.click('button[aria-label="Show sidebar"]')
  await sleep(300)
}

async function openEntry(page: Page): Promise<void> {
  await page.waitFor('document.querySelector("[data-testid=import-entry]")?.disabled === false', 8000)
  await page.click('[data-testid="import-entry"]')
  await page.waitForSelector(DIALOG)
}

async function closeDialog(page: Page): Promise<void> {
  await page.click(`${DIALOG} [data-testid="dialog-cancel"]`)
  await page.waitFor(`document.querySelector('${DIALOG}') === null`, 5000)
}

const waitList = (context: Pick<ScenarioContext, 'page' | 'check'>, label: string, count: number) =>
  gate(context, label, `document.querySelectorAll('${ROW}').length === ${String(count)}`)

interface Snap {
  readonly pixelsWide: number
  readonly width: number
  readonly rects: readonly { readonly selector: string; readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }[]
}

interface Shot {
  readonly name: string
  readonly width: number
  readonly url: string
  readonly wait: string
  readonly click: string
  readonly scope: string
  readonly mustHave: string[]
  readonly covering?: string[]
  readonly early?: string
}

const HIDE_SIDEBAR = `let ticks = 0; const hide = setInterval(() => { const button = document.querySelector('button[aria-label="Hide sidebar"]'); if (button !== null) button.click(); if (++ticks > 80) clearInterval(hide) }, 50)`

function webkit(dir: string, helper: string, { name, width, url, wait, click, scope, mustHave, covering = [], early }: Shot, check: Check): void {
  const run = spawnSync(helper, [url, join(dir, `${name}.png`), String(width), String(HEIGHT), wait, click, scope, `${scope} *`, ...mustHave, ...covering], { encoding: 'utf8', env: { ...process.env, ...(early === undefined ? {} : { MISHU_SNAP_SCRIPT: early }) } })
  if (run.status !== 0) {
    check(`WebKit ${name}: took the screenshot`, false, run.stderr)
    return
  }
  const snap = JSON.parse(run.stdout) as Snap
  const inside = snap.rects.filter((rect) => rect.right > rect.left)
  const out = inside.filter((rect) => rect.left < -0.5 || rect.right > width + 0.5)
  const onScreen = (selector: string) => snap.rects.some((rect) => rect.selector === selector && rect.right > rect.left && rect.bottom > rect.top && rect.left >= -0.5 && rect.right <= width + 0.5 && rect.top >= -0.5 && rect.bottom <= HEIGHT + 0.5)
  const missing = mustHave.filter((selector) => !onScreen(selector))
  const target = snap.rects.find((rect) => rect.selector === mustHave[0])
  const covered = target === undefined ? [] : snap.rects.filter((rect) => covering.includes(rect.selector) && rect.right > rect.left && rect.bottom > rect.top && rect.left < target.right && rect.right > target.left && rect.top < target.bottom && rect.bottom > target.top).map((rect) => rect.selector)
  check(`WebKit ${name}: painted at 1x, ${String(inside.length)} boxes laid out, none past the ${String(width)} px window, ${mustHave.join(' and ')} on screen${covering.length > 0 ? ' and not under the sidebar or the side panel' : ''}`, snap.pixelsWide === snap.width && inside.length > 0 && out.length === 0 && missing.length === 0 && covered.length === 0, { ratio: snap.pixelsWide / snap.width, out: out.slice(0, 3), missing, covered })
}

export const run: Scenario = async (context) => {
  const { page, run: info, shot, check } = context
  const step = { page, check }
  const alpha = join(info.workspace, 'alpha-api')
  const beta = join(info.workspace, 'beta-docs')
  const dir = join(info.scratch, 'real-import')
  mkdirSync(dir, { recursive: true })
  mkdirSync(alpha, { recursive: true })
  mkdirSync(beta, { recursive: true })
  const helper = join(dir, 'webkit-snap')
  const built = spawnSync('swiftc', ['-O', join(import.meta.dirname, '..', 'webkit-snap.swift'), '-o', helper], { encoding: 'utf8' })
  check('the WebKit snapshot helper compiled', built.status === 0, built.stderr)
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

  await withOwnServer(info, 'import', {
    env: { MISHU_FAKE_LIST: '1', MISHU_FAKE_FORK: '1' },
    seed: (data) => {
      seed(data, 'imp-pine', alpha, ago(180), [FIRST, 'Noted.', SECOND, 'Here are the files: seed-listing.txt'], { SEED_TOOL_TURN: '2' })
      seed(data, 'imp-active', alpha, ago(2), ['Why does the invoice total round down?', 'The cents are truncated before the tax is added.'], { SEED_TITLE: 'Billing: invoice totals round down' })
      seed(data, 'imp-long', beta, ago(26 * 60), ['Why are the exports cut short?', 'The disk fills up before the job ends.'], { SEED_TITLE: LONG_TITLE })
      seed(data, 'imp-broken', beta, ago(50 * 60), ['a question', 'an answer'], { SEED_TITLE: 'Corrupt transcript from last week', SEED_UNLOADABLE: 'the transcript is corrupt' })
    },
  }, async (server) => {
    try {
      await setWidth(page, 1100)
      await fresh(page, `${server.url}/?theme=light#/new`)
      await pickWelcomeAgent(page, { agent: 'fake' })
      await page.waitForSelector('[data-testid="new-session"]')
      const baseline = await page.eval<number>('document.documentElement.scrollWidth')

      check('the new-session screen shows the entry button "Import an earlier session"', ((await page.text('[data-testid="import-entry"]')) ?? '').trim() === 'Import an earlier session')
      await openEntry(page)
      await waitList(step, 'the dialog lists the four sessions of the agent', 4)
      check('the dialog is titled "Import an earlier session"', ((await page.text(`${DIALOG} h2`)) ?? '') === 'Import an earlier session')
      check('the list is newest first', JSON.stringify(await rowIds(page)) === JSON.stringify(['imp-active', 'imp-pine', 'imp-long', 'imp-broken']), await rowIds(page))
      check('each row shows its title, folder and relative time', await page.eval<boolean>(`[...document.querySelectorAll('${ROW}')].every((r) => r.querySelector('[data-testid="import-title"]').textContent.trim() !== '' && r.querySelector('[data-testid="import-folder"]').textContent.trim() !== '' && /ago|just now/.test(r.querySelector('[data-testid="import-when"]')?.textContent ?? ''))`))
      check('the titles are the agents own titles, or the first message when it has none', JSON.stringify(await titlesInList(page)) === JSON.stringify(['Billing: invoice totals round down', FIRST, LONG_TITLE, 'Corrupt transcript from last week']), await titlesInList(page))
      check('the folders read as short paths of the two folders', await page.eval<boolean>(`[...document.querySelectorAll('${ROW} [data-testid="import-folder"]')].map((e) => e.textContent).join('|') === 'workspace/alpha-api|workspace/alpha-api|workspace/beta-docs|workspace/beta-docs'`))
      check('the times read 2 minutes, 3 hours, 1 day and 2 days ago', JSON.stringify(await texts(page, '[data-testid="import-when"]')) === JSON.stringify(['2 minutes ago', '3 hours ago', '1 day ago', '2 days ago']), await texts(page, '[data-testid="import-when"]'))
      check('the standing note names the agent', ((await page.text('[data-testid="import-standing-note"]')) ?? '') === 'If this session is still open in Fake agent, close it there first. Both would write into the same history.', await page.text('[data-testid="import-standing-note"]'))
      const store = (await page.text('[data-testid="import-store"]')) ?? ''
      check('the "Read from" caption names the agent store', store === `Read from ${join(server.dataDir, 'fake-agent')}`, store)
      check('only the session active 2 minutes ago has the "Active recently" tag and the warning line', JSON.stringify(await page.eval<string[]>('[...document.querySelectorAll("[data-testid=import-active-tag]")].map((e) => e.closest("[data-testid=import-row]").dataset.session)')) === '["imp-active"]' && (await page.text('[data-testid="import-active-note"]')) === 'Active in the last 10 minutes. It may still be open in Fake agent.', await page.text('[data-testid="import-active-note"]'))
      check('every row offers Import', (await page.count('[data-testid="import-button"]')) === 4 && (await page.count('[data-testid="import-open"]')) === 0)
      await inLayouts(context, 'dialog list', dialogProblems)
      check('the page behind the dialog is no wider than before', (await page.eval<number>('document.documentElement.scrollWidth')) <= baseline, baseline)

      await page.replaceText('[data-testid="import-search"]', 'billing')
      await waitList(step, 'search "billing" narrows the list to one row', 1)
      check('and it is the billing session', JSON.stringify(await rowIds(page)) === '["imp-active"]')
      await page.replaceText('[data-testid="import-search"]', 'PINEAPPLE')
      await waitList(step, 'search "PINEAPPLE" matches the title text, ignoring case', 1)
      check('and it is the session that holds it', JSON.stringify(await rowIds(page)) === '["imp-pine"]')
      await page.replaceText('[data-testid="import-search"]', 'beta-docs')
      await waitList(step, 'search matches the folder too', 2)
      await page.replaceText('[data-testid="import-search"]', 'imp-long')
      await waitList(step, 'search matches the agent session id', 1)
      await page.replaceText('[data-testid="import-search"]', 'no-such-session-zzz')
      await gate(step, 'a query that matches nothing says "No session matches."', `(document.querySelector('[data-testid=import-empty]')?.textContent ?? '') === 'No session matches.' && document.querySelectorAll('${ROW}').length === 0`)
      await shot('search-empty')
      await page.replaceText('[data-testid="import-search"]', '')
      await waitList(step, 'clearing the search brings all four back', 4)
      const options = await page.eval<string[]>('[...document.querySelectorAll("[data-testid=import-folder] option")].map((o) => o.textContent)')
      check('the folder filter offers All folders and the two folders', JSON.stringify(options) === JSON.stringify(['All folders', 'workspace/alpha-api', 'workspace/beta-docs']), options)
      await page.eval(`(() => { const s = document.querySelector('[data-testid=import-folder]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ${JSON.stringify(beta)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      await waitList(step, 'the folder filter narrows the list to the two sessions of that folder', 2)
      check('and they are the ones of the folder', JSON.stringify(await rowIds(page)) === JSON.stringify(['imp-long', 'imp-broken']), await rowIds(page))
      await shot('folder-filtered')
      await page.eval(`(() => { const s = document.querySelector('[data-testid=import-folder]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ''); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      await waitList(step, 'All folders shows the four again', 4)

      const direct = await page.eval<{ status: number; message: string }>(`(async () => { const r = await fetch('/api/sessions/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', agentSessionId: 'imp-broken', cwd: ${JSON.stringify(beta)} }) }); return { status: r.status, message: (await r.json()).error.message } })()`)
      check('the server answers the failing session with a plain sentence', direct.status === 502 && direct.message === 'The fake agent could not load that session: the transcript is corrupt', direct)
      await page.click(`${row('imp-broken')} [data-testid="import-button"]`)
      await gate(step, 'importing the failing session shows the server sentence in the dialog', `document.querySelector('${DIALOG} [data-testid=dialog-error]')?.textContent === ${JSON.stringify(direct.message)}`)
      check('the sentence is an alert', (await page.count(`${DIALOG} [role="alert"][data-testid="dialog-error"]`)) === 1)
      check('the dialog stays open with the four rows and the failing Import enabled again', (await page.count(DIALOG)) === 1 && (await page.count(ROW)) === 4 && (await page.eval<boolean>(`document.querySelector('${row('imp-broken')} [data-testid=import-button]').disabled === false && document.querySelector('${row('imp-broken')} [data-testid=import-button]').textContent.trim() === 'Import'`)))
      check('no session appeared in the sidebar or on the server', (await page.count('[data-testid="session-row"]')) === 0 && (await apiSessions(page)).length === 0)
      await inLayouts(context, 'dialog error', dialogProblems)

      await closeDialog(page)
      await openEntry(page)
      await waitList(step, 'the dialog opened again lists the four sessions', 4)
      await page.click(`${row('imp-pine')} [data-testid="import-button"]`)
      await gate(step, 'importing a good session closes the dialog and opens a session', `document.querySelector('${DIALOG}') === null && location.hash.startsWith('#/sessions/')`, 15000)
      const pine = await sessionIdOf(page)
      await gate(step, 'the imported marker is shown in the transcript', 'document.querySelector("[data-testid=imported-marker]") !== null')
      await gate(step, 'the transcript shows the earlier messages', `document.querySelectorAll('${BUBBLES}').length === 2`)
      check('the earlier user messages are there', JSON.stringify(await texts(page, BUBBLES)) === JSON.stringify([FIRST, SECOND]), await texts(page, BUBBLES))
      const replies = await texts(page, '[data-testid="assistant-text"]')
      check('the earlier assistant replies are there', replies.length === 2 && replies[0] === 'Noted.' && replies[1]?.startsWith('Here are the files') === true, replies)
      if ((await page.count('[data-testid="tool-row"]')) === 0) await page.eval('document.querySelector("[data-testid=work-group] button, [data-testid=work-header]")?.click()')
      await sleep(300)
      check('the earlier tool call is a tool row', (await page.count('[data-testid="tool-row"]')) === 1 && ((await page.text('[data-testid="tool-row"]')) ?? '').includes('ls'), await page.text('[data-testid="tool-row"]'))
      await gate(step, 'the imported marker shows its sentence and the files line', `document.querySelectorAll('[data-testid=imported-marker]').length === 1 && document.querySelector('[data-testid=imported-files-note]')?.textContent === ${JSON.stringify(FILES_NOTE)}`)
      const summary = (await page.text('[data-testid="imported-summary"]')) ?? ''
      check('the first line reads "Imported from Fake agent: 2 earlier turns, last active 3 hours ago."', summary === 'Imported from Fake agent: 2 earlier turns, last active 3 hours ago.', summary)
      check('the marker sits after the earlier messages, before anything new', await page.eval<boolean>(`(() => { const t = document.querySelector('[data-testid=transcript]'); const all = [...t.querySelectorAll('${BUBBLES}, [data-testid=assistant-text], [data-testid=imported-marker]')]; return all.at(-1).dataset.testid === 'imported-marker' })()`))
      const listed = await apiSessions(page)
      check('the sidebar lists the session once, and the server holds one', (await page.count('[data-testid="session-row"]')) === 1 && (await page.count(`[data-testid="session-row"][data-session-id="${pine}"]`)) === 1 && listed.length === 1 && listed[0]?.imported?.messages === 2, listed)
      await shot('imported')
      check('the replayed messages show no clock, because the agent gave no time for them', (await page.count('[data-testid="user-time"]')) === 0)
      await inLayouts(context, 'session header', headerProblems, () => hideSidebar(page), 'no item of the header overlaps another, and a long title ends in an ellipsis')
      await showSidebar(page)
      if ((await page.count('button[aria-label="Show side panel"]')) > 0) await page.click('button[aria-label="Show side panel"]')
      await sleep(400)
      await inLayouts(context, 'imported transcript', transcriptProblems, () => hideSidebar(page))
      await showSidebar(page)

      await sleep(500)
      await page.eval('document.querySelector("[data-testid=transcript]").scrollTop = 0')
      await sendInComposer(page, 'recall')
      await gate(step, 'recall is answered with the code word from before the import', `[...document.querySelectorAll('[data-testid=assistant-text]')].some((e) => e.textContent.startsWith('recalled') && e.textContent.includes(${JSON.stringify(CODE_WORD)}))`, TURN_MS)
      await awaitIdle(page, TURN_MS)
      const recalled = (await texts(page, '[data-testid="assistant-text"]')).at(-1) ?? ''
      check('the message sent after the import shows its time and the replayed ones still show none', (await page.count('[data-testid="user-time"]')) === 1)
      check('the agent has the whole earlier history in that answer', recalled.startsWith('recalled 3: [1] Remember') && recalled.includes(SECOND), recalled)
      await shot('recalled')
      const before = { bubbles: await texts(page, BUBBLES), replies: await texts(page, '[data-testid="assistant-text"]') }
      await page.reload()
      await gate(step, 'after a reload the imported session is back with its marker', `location.hash === ${JSON.stringify(`#/sessions/${pine}`)} && document.querySelectorAll('[data-testid=imported-marker]').length === 1 && document.querySelectorAll('${BUBBLES}').length === 3`, 15000)
      await awaitIdle(page, TURN_MS)
      const after = { bubbles: await texts(page, BUBBLES), replies: await texts(page, '[data-testid="assistant-text"]') }
      check('the reload shows the same transcript with no message twice', JSON.stringify(after) === JSON.stringify(before) && new Set(after.bubbles.slice(0, 2)).size === 2, { before, after })
      check('there is still one marker and one tool row', (await page.count('[data-testid="imported-marker"]')) === 1 && (await page.count('[data-testid="tool-row"]')) === 1)

      await server.stop()
      await server.start()
      await fresh(page, `${server.url}/?theme=light#/sessions/${pine}`)
      await gate(step, 'after the server restarts the session shows the same transcript', `document.querySelectorAll('[data-testid=imported-marker]').length === 1 && document.querySelectorAll('${BUBBLES}').length === 3`, 20000)
      await awaitIdle(page, TURN_MS)
      check('the restart did not repeat the history', JSON.stringify(await texts(page, BUBBLES)) === JSON.stringify(before.bubbles), await texts(page, BUBBLES))
      await sendInComposer(page, 'recall')
      await gate(step, 'after the restart recall still answers with the code word', `[...document.querySelectorAll('[data-testid=assistant-text]')].filter((e) => e.textContent.startsWith('recalled') && e.textContent.includes(${JSON.stringify(CODE_WORD)})).length === 2`, TURN_MS)
      await awaitIdle(page, TURN_MS)
      check('and the session is still the only one', (await apiSessions(page)).length === 1)

      await fresh(page, `${server.url}/?theme=light#/new`)
      await pickWelcomeAgent(page, { agent: 'fake' })
      await openEntry(page)
      await waitList(step, 'the dialog opened again lists the four sessions as before', 4)
      check('the imported row says "In Mishu" and offers Open, not Import', await page.eval<boolean>(`(() => { const r = document.querySelector('${row('imp-pine')}'); return r.textContent.includes('In Mishu') && r.querySelector('[data-testid=import-open]')?.textContent.trim() === 'Open' && r.querySelector('[data-testid=import-button]') === null })()`))
      check('the other rows still offer Import and have no In Mishu tag', await page.eval<boolean>(`['imp-active', 'imp-long', 'imp-broken'].every((id) => { const r = document.querySelector('[data-testid=import-row][data-session="' + id + '"]'); return r.querySelector('[data-testid=import-button]') !== null && !r.textContent.includes('In Mishu') })`))
      check('the imported row has no Active recently note even though it was just continued', (await page.count(`${row('imp-pine')} [data-testid="import-active-note"]`)) === 0)
      await shot('dialog-in-mishu')
      await page.eval('window.__imports = []; const original = window.fetch; window.fetch = (input, init) => { if (String(input).includes("/api/sessions/import")) window.__imports.push(String(input)); return original(input, init) }')
      await page.click(`${row('imp-pine')} [data-testid="import-open"]`)
      await gate(step, 'Open closes the dialog and selects the same session', `document.querySelector('${DIALOG}') === null && location.hash === ${JSON.stringify(`#/sessions/${pine}`)}`)
      const calls = await page.eval<string[]>('window.__imports')
      check('Open sent no import request', calls.length === 0, calls)
      check('and no new session was created', (await apiSessions(page)).length === 1 && (await page.count('[data-testid="session-row"]')) === 1)
      await gate(step, 'the session it opened is the imported one, with its marker', 'document.querySelectorAll("[data-testid=imported-marker]").length === 1', 10000)

      await page.eval(`(() => { const r = document.querySelector('[data-testid=folder-group] button[title=${JSON.stringify(alpha)}]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`).then((at) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(at as { x: number; y: number }) }))
      await page.click('[data-testid="folder-menu"]')
      await gate(step, 'the folder menu of the sidebar offers "Import sessions from this folder"', `document.querySelector('[data-testid=menu-item-import-sessions]')?.textContent.includes('Import sessions from this folder')`)
      await shot('folder-menu')
      await page.click('[data-testid="menu-item-import-sessions"]')
      await page.waitForSelector(DIALOG)
      await waitList(step, 'the dialog opened from the folder menu lists only that folder', 2)
      check('they are the two sessions of that folder, the continued one first', JSON.stringify(await rowIds(page)) === JSON.stringify(['imp-pine', 'imp-active']), await rowIds(page))
      check('the folder filter shows that folder', await page.eval<boolean>(`document.querySelector('[data-testid=import-folder]').value === ${JSON.stringify(alpha)}`))
      await shot('folder-scoped')
      await closeDialog(page)

      await gate(step, 'the imported session is on screen for the rewind', `document.querySelectorAll('${BUBBLES}').length === 4`)
      await clickIn(page, '[data-testid="msg-rewind"]', 1)
      await page.waitForSelector('[data-testid="rewind-dialog"]')
      await gate(step, 'the rewind dialog of a message from before the import says why files cannot be restored', `document.querySelector('[data-testid=rewind-restore-reason]')?.textContent === ${JSON.stringify(BEFORE_IMPORT)}`, 10000)
      check('the files choice is disabled and the conversation-only choice is picked', await page.eval<boolean>('document.querySelector("[data-testid=rewind-restore]").hasAttribute("data-disabled") && !document.querySelector("[data-testid=rewind-keep]").hasAttribute("data-disabled") && document.querySelector("[data-testid=rewind-keep]").getAttribute("aria-checked") === "true"'))
      await shot('rewind-before-import')
      await page.click('[data-testid="dialog-confirm"]')
      await page.waitFor(`location.hash.startsWith("#/sessions/") && !location.hash.includes(${JSON.stringify(pine)})`, 15000)
      await gate(step, 'the rewind opened a new session with the branch marker', 'document.querySelector("[data-testid=branch-marker]") !== null')
      check('the new session holds only the message before the rewound one', JSON.stringify(await texts(page, BUBBLES)) === JSON.stringify([FIRST]), await texts(page, BUBBLES))
      await gate(step, 'the rewound message is in the composer', `document.querySelector('textarea[aria-label=Message]')?.value === ${JSON.stringify(SECOND)}`)
      await sendInComposer(page, 'recall')
      await gate(step, 'the new session remembers the earlier message', `[...document.querySelectorAll('[data-testid=assistant-text]')].some((e) => e.textContent.startsWith('recalled'))`, TURN_MS)
      await awaitIdle(page, TURN_MS)
      const rewound = (await texts(page, '[data-testid="assistant-text"]')).at(-1) ?? ''
      check('it remembers only the earlier message: the code word, and not the rewound ones', rewound.startsWith('recalled 2: [1] Remember') && rewound.includes(CODE_WORD) && !rewound.includes(SECOND), rewound)
      await shot('rewound')

      await page.goto('about:blank')
      await page.goto(`${server.url}/?theme=light#/sessions/${pine}`)
      await gate(step, 'the imported session again for the second rewind', `document.querySelectorAll('${BUBBLES}').length === 4`, 15000)
      await awaitIdle(page, TURN_MS)
      await clickIn(page, '[data-testid="msg-rewind"]', 2)
      await page.waitForSelector('[data-testid="rewind-dialog"]')
      await gate(step, 'the rewind dialog of a message sent after the import offers file restore', 'document.querySelector("[data-testid=rewind-restore]")?.hasAttribute("data-disabled") === false', 10000)
      check('and shows no reason for the files choice', (await page.count('[data-testid="rewind-restore-reason"]')) === 0)
      await shot('rewind-after-import')
      await page.click('[data-testid="dialog-cancel"]')

      if (built.status === 0) {
        const url = (theme: string, hash: string) => `${server.url}/?theme=${theme}#/${hash}`
        for (const { name, width } of WIDTHS) {
          for (const theme of THEMES) {
            const buttons = ['[data-testid="import-button"]', '[data-testid="import-open"]', '[data-testid="dialog-cancel"]']
            webkit(dir, helper, { name: `webkit-dialog-${name}-${theme}`, width, url: url(theme, 'new'), wait: '[data-testid="import-entry"]:not([disabled])', click: '[data-testid="import-entry"]', scope: DIALOG, mustHave: buttons }, check)
            const narrow = name === 'narrow'
            webkit(dir, helper, { name: `webkit-imported-${name}-${theme}`, width, url: url(theme, `sessions/${pine}`), wait: '[data-testid="imported-marker"]', click: narrow ? 'button[aria-label="Close side panel"]' : '-', scope: '[data-testid="imported-marker"]', mustHave: ['[data-testid="imported-summary"]', '[data-testid="imported-files-note"]'], covering: ['[aria-label="Sessions"]', '[data-testid="side-panel"]'], ...(narrow ? { early: HIDE_SIDEBAR } : {}) }, check)
          }
        }
      }
    } finally {
      await page.eval('document.documentElement.dataset.theme = "light"').catch(() => undefined)
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    }
  })
}
