import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { activeRow, backspace, clearField, gotoFresh, keyDown, keyEscape, keyUp, measureShell, MENTION_CHIP, MENU, menuKind, menuRows, NOTE, OPTION, snapEveryView, typeAtEnd } from '../composer.ts'
import { gate, MESSAGE, mockUrl, pickWelcomeAgent, startSessionFromWelcome } from '../scenario.ts'
import type { Scenario } from '../scenario.ts'

const MENTION_TEXT = 'Mishu mention fixture\nThe mention word is ZINNIA-9083.\n'
const STRIP_CHIP = `[data-testid="mention-strip"] ${MENTION_CHIP}`
const SENT_CHIP = `[data-testid="user-files"] ${MENTION_CHIP}`
const menuIsOpen = `document.querySelector(${JSON.stringify(MENU)}) !== null`
const menuIsClosed = `document.querySelector(${JSON.stringify(MENU)}) === null`
const fieldIs = (text: string) => `document.querySelector(${JSON.stringify(MESSAGE)}).value === ${JSON.stringify(text)}`
const withoutGit = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))

function makeRepo(root: string): string {
  rmSync(root, { recursive: true, force: true })
  const files: Record<string, string> = {
    '.gitignore': 'ignored.log\nbuild/\n',
    'mention.txt': MENTION_TEXT,
    'README.md': '# scratch repo\n',
    'src/mention-helper.ts': 'export const helper = 1\n',
    'src/index.ts': 'export {}\n',
    'docs/notes.md': 'notes\n',
    'ignored.log': 'secret log\n',
    'build/out.js': 'ignored build output\n',
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  writeFileSync(join(dirname(root), 'outside-secret.txt'), 'outside the folder\n')
  symlinkSync(join(dirname(root), 'outside-secret.txt'), join(root, 'link-out.txt'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env: withoutGit(), stdio: 'ignore' })
  git('init', '-q')
  git('add', '.gitignore', 'mention.txt', 'README.md', 'src', 'docs')
  return root
}

export const run: Scenario = async ({ page, base, run: info, shot, check }) => {
  const step = { page, check }
  const real = info.mode !== 'mock'
  const folder = real ? makeRepo(join(info.scratch, 'mention-repo')) : '/home/me/relay-sdk'
  const sorted = real ? 'men' : 'ret'
  const target = real ? 'mention.txt' : 'packages/client/src/retry.ts'
  const targetQuery = real ? 'mention.tx' : 'packages/client/src/retry.t'

  if (real) {
    await gotoFresh(page, `${base}?theme=light#/new`)
    await startSessionFromWelcome({ page, message: 'hello', folder, agent: 'fake' })
    await gate(step, 'the session is up and the agent has answered', 'document.querySelector("[data-testid=assistant-text]")?.textContent === "echo: hello"', 15000)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  } else {
    await gotoFresh(page, mockUrl(base, '&theme=light', '#/sessions/s-fix-flaky'))
    await page.waitForSelector('[data-testid="composer"]')
  }
  const shell = await measureShell(page)
  const view = { page, shot, check }
  const bubbles = 'document.querySelectorAll("[data-testid=user-bubble]").length'

  if (real) {
    const listing = (await (await fetch(`${base}api/files?cwd=${encodeURIComponent(folder)}&q=`)).json()) as { files: string[] }
    check('the server lists the tracked and untracked files of the repo', ['mention.txt', 'README.md', 'src/mention-helper.ts', 'docs/notes.md'].every((path) => listing.files.includes(path)), listing.files)
    check('the server never lists a git-ignored file, a file inside an ignored folder or a symlink out of the folder', !listing.files.some((path) => path === 'ignored.log' || path.startsWith('build/') || path === 'link-out.txt'), listing.files)
  }

  await page.type(MESSAGE, '@')
  await gate(step, 'typing @ opens the file menu', `${menuIsOpen} && document.querySelector(${JSON.stringify(MENU)}).dataset.kind === 'mention'`, 8000)
  const first = await menuRows(page)
  check('an empty query lists files with the shallowest paths first', first.length > 1 && !first[0]?.includes('/'), first)
  if (real) check('the empty query lists no ignored file', !first.some((path) => path === 'ignored.log' || path.startsWith('build/') || path === 'link-out.txt'), first)

  await typeAtEnd(page, MESSAGE, sorted)
  await gate(step, 'typing a few letters narrows the list to matching files', `${fieldIs(`@${sorted}`)} && [...document.querySelectorAll(${JSON.stringify(OPTION)})].length > 1 && [...document.querySelectorAll(${JSON.stringify(OPTION)})].every((row) => row.title.toLowerCase().includes(${JSON.stringify(sorted[0] ?? '')}))`, 8000)
  const rows = await menuRows(page)
  check('the best match is first', rows[0] === target || (!real && rows[0]?.endsWith('retry.ts') === true), rows)
  check('the first row is the active one', (await activeRow(page)) === 0)
  await snapEveryView(view, 'at-open', { shell })

  await keyDown(page)
  check('ArrowDown moves to the next file', (await activeRow(page)) === 1, await activeRow(page))
  await keyUp(page)
  check('ArrowUp moves back', (await activeRow(page)) === 0, await activeRow(page))
  await keyDown(page)
  const chosen = rows[1] ?? ''
  const sentBefore = await page.eval<number>(bubbles)
  await page.pressEnter()
  await gate(step, 'Enter picks the highlighted file and inserts @path with a trailing space', fieldIs(`@${chosen} `))
  await gate(step, 'the menu closes after the pick', menuIsClosed)
  await gate(step, 'a mention chip with the path shows above the text', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 1 && document.querySelector(${JSON.stringify(STRIP_CHIP)}).textContent === ${JSON.stringify(chosen)}`)
  check('Enter with the menu open did not send the message', (await page.eval<number>(bubbles)) === sentBefore)
  await snapEveryView(view, 'at-chip', { shell })

  await page.click(`[data-testid="mention-strip"] [data-testid="mention-chip-remove"]`)
  await gate(step, 'removing the chip takes its @path token out of the text', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 0 && ${fieldIs('')}`)

  await typeAtEnd(page, MESSAGE, `@${sorted}`)
  await gate(step, 'the menu opens again with the same matches', `${menuIsOpen} && document.querySelector(${JSON.stringify(OPTION)}).title === ${JSON.stringify(rows[0] ?? '')}`, 8000)
  const reopened = await activeRow(page)
  check('a menu reopened for the same query starts on its first row, not on the row last picked', reopened === 0, { active: reopened, rows: await menuRows(page) })
  await page.pressEnter()
  await gate(step, 'a file can be picked again after its chip was removed', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 1 && ${fieldIs(`@${rows[Math.max(reopened, 0)] ?? ''} `)}`)
  await backspace(page, MESSAGE, 2)
  await gate(step, 'editing the token so it no longer names the file drops the chip', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 0`)
  await keyEscape(page)
  await clearField(page, MESSAGE)

  await typeAtEnd(page, MESSAGE, '@zzzq')
  await gate(step, 'a query with no match shows the note', `document.querySelector(${JSON.stringify(NOTE)})?.textContent === 'No matching files' && ${menuIsClosed}`, 8000)
  await snapEveryView(view, 'at-empty', { shell })
  await clearField(page, MESSAGE)

  await typeAtEnd(page, MESSAGE, 'mail me at a@b.com')
  await page.waitFor('true', 600)
  check('an at sign inside an email address opens nothing', (await page.count(MENU)) === 0 && (await page.count(NOTE)) === 0)
  await clearField(page, MESSAGE)

  await typeAtEnd(page, MESSAGE, 'please read ')
  await typeAtEnd(page, MESSAGE, `@${targetQuery}`)
  await gate(step, 'a mention can start after other words', `${menuIsOpen} && document.querySelector(${JSON.stringify(OPTION)}).title === ${JSON.stringify(target)}`, 8000)
  await page.pressEnter()
  await typeAtEnd(page, MESSAGE, 'and tell me what it says')
  await gate(step, 'the text holds the @path and the words around it', fieldIs(`please read @${target} and tell me what it says`))
  await gate(step, 'the live mention shows as a chip', `document.querySelector(${JSON.stringify(STRIP_CHIP)})?.textContent === ${JSON.stringify(target)}`)
  await page.click('[data-testid="send-button"]')
  await gate(step, 'the sent message keeps @path in its text', `[...document.querySelectorAll('[data-testid=user-bubble]')].some((e) => e.textContent.includes(${JSON.stringify(`@${target}`)}))`, 8000)
  await gate(step, 'the sent message shows the mention chip', `document.querySelector(${JSON.stringify(SENT_CHIP)})?.textContent === ${JSON.stringify(target)}`)
  check('the composer is emptied of its chip after sending', (await page.count(STRIP_CHIP)) === 0)
  if (real) {
    const sha = createHash('sha256').update(MENTION_TEXT).digest('hex')
    await gate(step, 'the agent opened the mentioned file and quoted its first line', `[...document.querySelectorAll('[data-testid=assistant-text]')].some((e) => e.textContent.includes('first line: Mishu mention fixture'))`, 15000)
    await gate(step, 'the agent reports the exact size and sha256 of the real file', `[...document.querySelectorAll('[data-testid=assistant-text]')].some((e) => e.textContent.includes('link mention.txt ${String(MENTION_TEXT.length)} bytes sha256 ${sha}'))`, 15000)
    await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  }
  await shot('at-sent')

  if (real) {
    await page.reload()
    await gate(step, 'after a reload the sent message still shows the mention chip', `document.querySelector(${JSON.stringify(SENT_CHIP)})?.textContent === 'mention.txt'`, 15000)
  }

  await gotoFresh(page, real ? `${base}?theme=light#/new` : mockUrl(base, '&theme=light', '#/new'))
  await pickWelcomeAgent(page, real ? { agent: 'fake', folder } : { agent: 'claude', folder })
  await page.type(MESSAGE, `@${real ? 'men' : 'ret'}`)
  await gate(step, 'the welcome composer shows the file menu once a folder is chosen', `${menuIsOpen} && document.querySelector(${JSON.stringify(MENU)}).dataset.kind === 'mention'`, 8000)
  await snapEveryView(view, 'at-welcome', { shell })
  await page.pressEnter()
  await gate(step, 'picking a file on the welcome composer shows its chip', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 1`)
  await clearField(page, MESSAGE)
  await gate(step, 'clearing the text drops the welcome chip', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 0`)

  await page.replaceText('input[aria-label="Folder"]', '')
  await page.type(MESSAGE, '@')
  await page.waitFor('true', 700)
  check('with no folder chosen the welcome composer opens no file menu', (await menuKind(page)) === null && (await page.count(NOTE)) === 0)
  await snapEveryView(view, 'at-welcome-no-folder', { shell })
  await clearField(page, MESSAGE)

  if (real) {
    await page.replaceText('input[aria-label="Folder"]', folder)
    await page.type(MESSAGE, '@mention.tx')
    await gate(step, 'the menu is back once the folder is typed again', menuIsOpen, 8000)
    await page.pressEnter()
    await gate(step, 'the first prompt carries the mention', `document.querySelectorAll(${JSON.stringify(STRIP_CHIP)}).length === 1`)
    await typeAtEnd(page, MESSAGE, 'what is the first line')
    await page.waitFor('!document.querySelector("[data-testid=start-button]").disabled')
    await page.click('[data-testid="start-button"]')
    await gate(step, 'sending from the welcome composer opens the session', 'location.hash.startsWith("#/sessions/")', 15000)
    await gate(step, 'the first prompt reached the agent with the file', `document.querySelector(${JSON.stringify(SENT_CHIP)})?.textContent === 'mention.txt' && [...document.querySelectorAll('[data-testid=assistant-text]')].some((e) => e.textContent.includes('first line: Mishu mention fixture'))`, 15000)
    await shot('at-welcome-sent')
  }
}
