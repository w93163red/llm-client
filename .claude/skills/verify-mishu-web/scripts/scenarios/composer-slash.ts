import { activeRow, clearField, GHOST, gotoFresh, keyDown, keyEscape, keyTab, keyUp, measureShell, MENU, menuDescriptions, menuKind, menuRows, OPTION, snapEveryView, startFreshFakeSession, typeAtEnd } from '../composer.ts'
import { awaitIdle, closeSettings, gate, MESSAGE, mockUrl, pickAgentInSettings, pickWelcomeAgent, sendInComposer } from '../scenario.ts'
import type { RunInfo, Scenario } from '../scenario.ts'

export const skip = (info: RunInfo): string | undefined =>
  info.mode !== 'mock' && info.fakeCommands !== true ? 'the real server must be launched with MISHU_FAKE_COMMANDS=1' : undefined

const MOCK_COMMANDS = ['/compact', '/review', '/init', '/model', '/help']
const FAKE_COMMANDS = ['/review', '/init', '/compact']
const REFRESHED_COMMANDS = ['/ship', '/status']
const BUBBLES = 'document.querySelectorAll("[data-testid=user-bubble]").length'
const menuIsOpen = `document.querySelector(${JSON.stringify(MENU)}) !== null`
const menuIsClosed = `document.querySelector(${JSON.stringify(MENU)}) === null`
const ghostIs = (text: string) => `document.querySelector(${JSON.stringify(GHOST)})?.textContent === ${JSON.stringify(text)}`
const fieldIs = (text: string) => `document.querySelector(${JSON.stringify(MESSAGE)}).value === ${JSON.stringify(text)}`

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  const real = info.mode !== 'mock'
  const announced = real ? FAKE_COMMANDS : MOCK_COMMANDS
  const reviewHint = real ? 'what to review' : 'a file or a concern to focus on'

  let session: string
  if (real) {
    session = `#/sessions/${encodeURIComponent((await startFreshFakeSession({ page, base, run: info, message: 'hello' })).id)}`
  } else {
    session = '#/sessions/s-fix-flaky'
    await gotoFresh(page, mockUrl(base, '&theme=light', session))
    await page.waitForSelector('[data-testid="composer"]')
  }
  const shell = await measureShell(page)
  const view = { page, shot, check }

  await page.type(MESSAGE, '/')
  await gate(step, 'typing a slash at the start of the message opens the command menu', `${menuIsOpen} && document.querySelector(${JSON.stringify(MENU)}).dataset.kind === 'command'`)
  check('the menu lists the commands the agent announced, in its order', JSON.stringify(await menuRows(page)) === JSON.stringify(announced), await menuRows(page))
  check('each row shows the command description', (await menuDescriptions(page)).every((text) => text.length > 3), await menuDescriptions(page))
  check('the first row is the active one', (await activeRow(page)) === 0)
  await snapEveryView(view, 'slash-open', { shell })

  await keyUp(page)
  check('ArrowUp on the first row wraps to the last row', (await activeRow(page)) === announced.length - 1, await activeRow(page))
  await keyDown(page)
  check('ArrowDown on the last row wraps to the first row', (await activeRow(page)) === 0, await activeRow(page))
  await keyDown(page)
  check('ArrowDown moves to the next row', (await activeRow(page)) === 1, await activeRow(page))
  await keyUp(page)
  check('ArrowUp moves back to the first row', (await activeRow(page)) === 0, await activeRow(page))
  check('the arrow keys leave the typed text alone', (await page.eval<string>(`document.querySelector(${JSON.stringify(MESSAGE)}).value`)) === '/')

  await typeAtEnd(page, MESSAGE, 're')
  await gate(step, 'typing re filters the menu to the commands that match', `${fieldIs('/re')} && document.querySelector(${JSON.stringify(OPTION)})?.textContent.startsWith('/review')`)
  const filtered = await menuRows(page)
  check(real ? 'the filtered menu holds review only' : 'the filtered menu starts with review', real ? JSON.stringify(filtered) === JSON.stringify(['/review']) : filtered[0] === '/review', filtered)
  await snapEveryView(view, 'slash-filtered', { shell })

  const before = await page.eval<number>(BUBBLES)
  await page.pressEnter()
  await gate(step, 'Enter picks the active command and inserts it with a trailing space', fieldIs('/review '))
  await gate(step, 'the menu closes after the pick', menuIsClosed)
  await gate(step, `the command's input hint shows as ghost text after the inserted command (${reviewHint})`, ghostIs(`/review ${reviewHint}`))
  await page.waitFor('true', 400)
  check('Enter with the menu open did not send the message', (await page.eval<number>(BUBBLES)) === before)
  await snapEveryView(view, 'slash-ghost', { shell })

  await typeAtEnd(page, MESSAGE, 'the diff')
  await gate(step, 'the ghost hint disappears as soon as the user types', `document.querySelector(${JSON.stringify(GHOST)}) === null && ${fieldIs('/review the diff')}`)

  await clearField(page, MESSAGE)
  await typeAtEnd(page, MESSAGE, '/in')
  await gate(step, 'typing /in opens the menu on init', `${menuIsOpen} && document.querySelector(${JSON.stringify(OPTION)}).textContent.startsWith('/init')`)
  await keyTab(page)
  await gate(step, 'Tab also picks the active command', `${fieldIs('/init ')} && ${menuIsClosed}`)
  check('a command with no input hint shows no ghost text', (await page.count(GHOST)) === 0)
  await clearField(page, MESSAGE)

  await typeAtEnd(page, MESSAGE, '/re')
  await gate(step, 'the menu opens again for /re', menuIsOpen)
  await keyEscape(page)
  await gate(step, 'Escape closes the menu', menuIsClosed)
  check('Escape leaves the typed text in the box', (await page.eval<string>(`document.querySelector(${JSON.stringify(MESSAGE)}).value`)) === '/re')
  await typeAtEnd(page, MESSAGE, 'v')
  check('the menu stays closed while the same word is still being typed', (await page.count(MENU)) === 0)

  await clearField(page, MESSAGE)
  await typeAtEnd(page, MESSAGE, '/')
  await gate(step, 'a bare slash opens the full menu again', menuIsOpen)
  await keyDown(page)
  await keyEscape(page)
  await clearField(page, MESSAGE)
  await typeAtEnd(page, MESSAGE, '/')
  await gate(step, 'the menu reopens for a bare slash', menuIsOpen)
  const reopened = await activeRow(page)
  check('a menu reopened for the same query starts on its first row, not on the row last highlighted', reopened === 0, { active: reopened, rows: await menuRows(page) })
  await clearField(page, MESSAGE)
  await typeAtEnd(page, MESSAGE, 'please run /')
  await page.waitFor('true', 400)
  check('a slash in the middle of a sentence opens no menu', (await page.count(MENU)) === 0)
  await shot('slash-mid-sentence')
  await clearField(page, MESSAGE)
  await typeAtEnd(page, MESSAGE, 'a/re')
  await page.waitFor('true', 300)
  check('a slash inside a word opens no menu', (await page.count(MENU)) === 0)
  await clearField(page, MESSAGE)

  if (!real) {
    await gotoFresh(page, mockUrl(base, '&theme=light', '#/sessions/s-review'))
    await page.waitForSelector('[data-testid="composer"]')
    await page.type(MESSAGE, '/')
    await page.waitFor('true', 400)
    check('a session whose agent announced no commands opens no menu', (await page.count(MENU)) === 0)
    await snapEveryView(view, 'slash-none', { shell })
  }

  if (real) {
    await gotoFresh(page, `${base}?theme=light${session}`)
    await page.waitForSelector('[data-testid="composer"]')
    await sendInComposer(page, 'refresh commands')
    await awaitIdle(page, 15000)
    await page.type(MESSAGE, '/')
    await gate(step, 'after the agent refreshed its commands the menu lists the new ones', `${menuIsOpen} && ${JSON.stringify(REFRESHED_COMMANDS)}.every((name, i) => document.querySelectorAll(${JSON.stringify(OPTION)})[i]?.firstElementChild.textContent === name)`, 8000)
    check('the refreshed menu holds exactly ship and status', JSON.stringify(await menuRows(page)) === JSON.stringify(REFRESHED_COMMANDS), await menuRows(page))
    await snapEveryView(view, 'slash-refreshed', { shell })
    await page.click(OPTION)
    await gate(step, 'clicking the first row picks ship and shows its own hint as ghost text', `${fieldIs('/ship ')} && ${ghostIs('/ship version')}`)
    await clearField(page, MESSAGE)
  }

  await gotoFresh(page, real ? `${base}?theme=light#/new` : mockUrl(base, '&theme=light', '#/new'))
  await pickWelcomeAgent(page, real ? { agent: 'fake', folder: info.workspace } : { agent: 'claude' })
  await page.type(MESSAGE, '/')
  await gate(step, 'the welcome composer shows the command menu for the chosen agent once an earlier session announced commands', `${menuIsOpen} && document.querySelector(${JSON.stringify(MENU)}).dataset.kind === 'command'`, 8000)
  const welcomeRows = await menuRows(page)
  check('the welcome menu lists what the agent last announced', JSON.stringify(welcomeRows) === JSON.stringify(real ? REFRESHED_COMMANDS : MOCK_COMMANDS), welcomeRows)
  await snapEveryView(view, 'slash-welcome', { shell })
  if (real) {
    await clearField(page, MESSAGE)
    await pickAgentInSettings(page, 'claude')
    await closeSettings(page)
    await page.type(MESSAGE, '/')
    await page.waitFor('true', 600)
    check('an agent that never announced commands gets no menu on the welcome composer', (await menuKind(page)) === null)
    await snapEveryView(view, 'slash-welcome-none', { shell })
  }
}
