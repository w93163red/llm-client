import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: ime-webkit.ts <real-or-built-run-dir>')
  process.exit(2)
}
const { port, mode, workspace } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number; mode: string; workspace: string }
if (mode === 'mock') {
  console.error('ime-webkit.ts needs a real or built run: it sends through the fake agent')
  process.exit(2)
}

const dir = join(runDir, 'ime-webkit')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-ime')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-ime.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}

const base = `http://127.0.0.1:${String(port)}/`
const BOX = 'textarea[aria-label="Message"]'
const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ime-webkit: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const RECORDER = `window.__keys = []; for (const type of ['keydown', 'compositionstart', 'compositionend']) document.addEventListener(type, (e) => window.__keys.push(type === 'keydown' ? 'keydown:' + e.key + ':' + e.keyCode + ':' + e.isComposing + ':' + e.metaKey : type), true);`
const STORE_MODIFIER = `try { localStorage.setItem('mishu.sendKey', 'modifier') } catch (e) {}`
const STORE_ENTER = `try { localStorage.removeItem('mishu.sendKey') } catch (e) {}`

const bubbles = 'document.querySelectorAll("[data-testid=user-bubble]").length'
const bubbleTexts = '[...document.querySelectorAll("[data-testid=user-bubble]")].map((e) => e.textContent.trim())'
const value = `document.querySelector(${JSON.stringify(BOX)}).value`

interface Run {
  readonly output: Map<string, unknown>
  readonly status: number
  readonly stderr: string
}

function webkit(url: string, wait: string, init: string, steps: readonly string[]): Run {
  const run = spawnSync(helper, [url, '1440', '900', wait, init, ...steps], { encoding: 'utf8', timeout: 60000 })
  const output = new Map<string, unknown>()
  for (const line of run.stdout.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) output.set(line.slice(0, eq), JSON.parse(line.slice(eq + 1)) as unknown)
  }
  return { output, status: run.status ?? 1, stderr: run.stderr }
}

const created = await fetch(`${base}api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', cwd: workspace }) })
const { id } = (await created.json()) as { id: string }
const sessionUrl = (theme: string) => `${base}?theme=${theme}#/sessions/${encodeURIComponent(id)}`

const confirmWithEnter = (box: string) => [`focus:${box}`, 'mark:ni', 'mark:nihao', 'commit:你好', 'key:enter', 'wait:300']
const record = (label: string, run: Run) => { writeFileSync(join(dir, `${label}.json`), JSON.stringify({ ...Object.fromEntries(run.output), stderr: run.stderr }, null, 2)) }

const baseline = webkit(`data:text/html,<textarea id=t autofocus></textarea>`, 'textarea', RECORDER, [...confirmWithEnter('textarea'), `eval:value=document.querySelector("textarea").value`, 'eval:events=window.__keys'])
record('baseline-plain-textarea', baseline)
check('the helper drives real marked text: WebKit fires compositionstart, then compositionend before the confirming Enter keydown', JSON.stringify(baseline.output.get('events')) === JSON.stringify(['compositionstart', 'compositionend', 'keydown:Enter:13:false:false']), baseline.output.get('events'))
check('a plain textarea gets a new line from that Enter, so the hazard is real', baseline.output.get('value') === '你好\n', baseline.output.get('value'))

const enterMode = webkit(sessionUrl('light'), BOX, `${RECORDER}${STORE_ENTER}`, [
  ...confirmWithEnter(BOX),
  `eval:valueAfterConfirm=${value}`, `eval:bubblesAfterConfirm=${bubbles}`, 'eval:events=window.__keys',
  'key:shift-enter', 'wait:100', `eval:valueAfterShift=${value}`, `eval:bubblesAfterShift=${bubbles}`,
  `focus:${BOX}`, 'key:enter', 'wait:200', 'key:enter', 'wait:1500',
  `eval:bubblesAfterEnter=${bubbles}`, `eval:texts=${bubbleTexts}`,
])
record('enter-mode', enterMode)
check('Enter mode: the confirming Enter sends nothing and adds no new line', enterMode.output.get('bubblesAfterConfirm') === 0 && enterMode.output.get('valueAfterConfirm') === '你好', [enterMode.output.get('bubblesAfterConfirm'), enterMode.output.get('valueAfterConfirm')])
check('Enter mode: the page saw compositionend before the Enter keydown', JSON.stringify(enterMode.output.get('events')) === JSON.stringify(['compositionstart', 'compositionend', 'keydown:Enter:13:false:false']), enterMode.output.get('events'))
check('Enter mode: Shift+Enter makes a new line and sends nothing', enterMode.output.get('valueAfterShift') === '你好\n' && enterMode.output.get('bubblesAfterShift') === 0, [enterMode.output.get('valueAfterShift'), enterMode.output.get('bubblesAfterShift')])
check('Enter mode: the next Enter sends the confirmed text', enterMode.output.get('bubblesAfterEnter') === 1 && JSON.stringify(enterMode.output.get('texts')).includes('你好'), [enterMode.output.get('bubblesAfterEnter'), enterMode.output.get('texts'), enterMode.stderr])

const modifierMode = webkit(sessionUrl('light'), BOX, `${RECORDER}${STORE_MODIFIER}`, [
  ...confirmWithEnter(BOX),
  `eval:valueAfterConfirm=${value}`, `eval:bubblesAfterConfirm=${bubbles}`,
  'wait:200', 'key:enter', 'wait:200', `eval:valueAfterEnter=${value}`, `eval:bubblesAfterEnter=${bubbles}`,
  'key:cmd-enter', 'wait:1500', `eval:bubblesAfterCmd=${bubbles}`, `eval:texts=${bubbleTexts}`, 'eval:events=window.__keys',
])
record('modifier-mode', modifierMode)
check('⌘Enter mode: the confirming Enter sends nothing and adds no new line', modifierMode.output.get('bubblesAfterConfirm') === 1 && modifierMode.output.get('valueAfterConfirm') === '你好', [modifierMode.output.get('bubblesAfterConfirm'), modifierMode.output.get('valueAfterConfirm')])
check('⌘Enter mode: the next plain Enter makes a new line and sends nothing', modifierMode.output.get('valueAfterEnter') === '你好\n' && modifierMode.output.get('bubblesAfterEnter') === 1, [modifierMode.output.get('valueAfterEnter'), modifierMode.output.get('bubblesAfterEnter')])
check('⌘Enter mode: ⌘Enter sends, and the page saw metaKey on that keydown', modifierMode.output.get('bubblesAfterCmd') === 2 && JSON.stringify(modifierMode.output.get('events')).includes('keydown:Enter:13:false:true'), [modifierMode.output.get('bubblesAfterCmd'), modifierMode.output.get('events'), modifierMode.stderr])

for (const theme of ['light', 'dark']) {
  const page = webkit(`${base}?theme=${theme}#/settings/general`, '[data-testid="general-settings"]', STORE_MODIFIER, ['wait:300', `shot:${join(dir, `settings-general-${theme}.png`)}`, 'eval:picked=document.querySelector("[role=radiogroup] [aria-checked=true]").textContent'])
  check(`${theme}: the General page draws in WebKit at 1x and shows the stored choice`, page.status === 0 && page.output.get('shot') === '1440x900' && /^(⌘Enter|Ctrl\+Enter) to send$/.test(String(page.output.get('picked'))), [page.output.get('picked'), page.output.get('shot'), page.stderr])
}

for (const theme of ['light', 'dark']) {
  const page = webkit(sessionUrl(theme), BOX, STORE_MODIFIER, [`focus:${BOX}`, 'mark:ni', 'mark:nihao', 'wait:300', `shot:${join(dir, `composer-marked-modifier-${theme}.png`)}`, 'eval:placeholder=document.querySelector("textarea[aria-label=Message]").placeholder', 'eval:title=document.querySelector("[data-testid=send-button]").title'])
  check(`${theme}: the composer in ⌘Enter mode draws marked text in WebKit at 1x and names its key`, page.status === 0 && page.output.get('shot') === '1440x900' && /^Send \((⌘Enter|Ctrl\+Enter)\)$/.test(String(page.output.get('title'))) && String(page.output.get('placeholder')).includes('to send'), [page.output.get('title'), page.output.get('placeholder'), page.stderr])
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
