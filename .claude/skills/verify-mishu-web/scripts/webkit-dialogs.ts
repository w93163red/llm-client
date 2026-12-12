import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WIDTH = 1440
const HEIGHT = 900
const ROW = '[data-testid="session-row"][data-session-id="s-jitter"]'
const RENAME = '[data-testid="rename-dialog"]'
const DELETE = '[data-testid="delete-dialog"]'
const PALETTE = '[data-testid="search-palette"]'
const OVERLAY = '[data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"]'
const OUTSIDE = `${OVERLAY}@-600,-300`
// This WKWebView reports document.visibilityState "hidden", so it never advances a CSS animation (an entering dialog would stay at opacity 0 in the shots) and never runs requestAnimationFrame, which is where Base UI moves focus into a dialog. The first focus of a dialog is therefore checked in Chrome (context-menu, delete-session); here the harness checks the role, Escape, the click outside and where focus goes back to.
const STILL = '*, *::before, *::after { animation: none !important; transition: none !important; }'
const active = "document.activeElement?.getAttribute('data-testid')"
const gone = (selector: string) => `(document.querySelector('${selector}') === null)`

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: webkit-dialogs.ts <mock-run-dir>')
  process.exit(2)
}
const { port, mode } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number; mode: string }
if (mode !== 'mock') {
  console.error('webkit-dialogs.ts needs a mock run')
  process.exit(2)
}

const dir = join(runDir, 'webkit-dialogs')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-menu')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-menu.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}

const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  webkit-dialogs: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

for (const theme of ['light', 'dark']) {
  const shot = (name: string) => `shot:${join(dir, `${name}-${theme}.png`)}`
  const steps = [
    'eval:dpr=window.devicePixelRatio',
    `eval:still=(document.head.appendChild(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(STILL)} })), true)`,
    `eval:row=(document.querySelector('${ROW} button').focus(), document.activeElement === document.querySelector('${ROW} button'))`,
    'key:shift-f10',
    'key:down',
    'key:enter',
    'wait:700',
    `eval:rename_open=({ dialog: !${gone(RENAME)}, role: document.querySelector('${RENAME}')?.getAttribute('role') })`,
    shot('rename'),
    'key:escape',
    'wait:500',
    `eval:rename_escape=({ gone: ${gone(RENAME)}, onRow: document.activeElement === document.querySelector('${ROW} button') })`,
    'key:shift-f10',
    'key:down',
    'key:enter',
    'wait:700',
    `press:${OUTSIDE}`,
    'release:x',
    'wait:500',
    `eval:rename_outside=({ gone: ${gone(RENAME)}, onRow: document.activeElement === document.querySelector('${ROW} button') })`,
    'key:shift-f10',
    'key:end',
    'key:enter',
    'wait:700',
    `eval:delete_open=({ dialog: !${gone(DELETE)}, role: document.querySelector('${DELETE}')?.getAttribute('role') })`,
    shot('delete'),
    'key:escape',
    'wait:500',
    `eval:delete_escape=({ gone: ${gone(DELETE)}, onRow: document.activeElement === document.querySelector('${ROW} button') })`,
    'key:shift-f10',
    'key:end',
    'key:enter',
    'wait:700',
    `press:${OUTSIDE}`,
    'release:x',
    'wait:500',
    `eval:delete_outside=({ gone: ${gone(DELETE)}, onRow: document.activeElement === document.querySelector('${ROW} button') })`,
    `eval:rail=(document.querySelector('[data-testid="rail-search"]').focus(), true)`,
    'key:enter',
    'wait:700',
    `eval:search_open=({ palette: !${gone(PALETTE)} })`,
    shot('search'),
    'key:escape',
    'wait:500',
    `eval:search_escape=({ gone: ${gone(PALETTE)}, onRail: ${active} === 'rail-search' })`,
    `eval:rail=(document.querySelector('[data-testid="rail-search"]').focus(), true)`,
    'key:enter',
    'wait:700',
    `press:${OUTSIDE}`,
    'release:x',
    'wait:500',
    `eval:search_outside=({ gone: ${gone(PALETTE)}, onRail: ${active} === 'rail-search' })`,
  ]
  const url = `http://127.0.0.1:${String(port)}/?mock=1&theme=${theme}#/sessions/s-fix-flaky`
  const run = spawnSync(helper, [url, String(WIDTH), String(HEIGHT), '[data-testid="session-row"]', ...steps], { encoding: 'utf8', timeout: 120_000 })
  if (run.status !== 0) {
    check(`${theme}: WebKit ran every step`, false, [run.stderr, run.stdout])
    continue
  }
  const got = new Map<string, unknown>()
  for (const line of run.stdout.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) got.set(line.slice(0, eq), JSON.parse(line.slice(eq + 1)))
  }
  const at = (key: string) => got.get(key)
  const t = `${theme}:`
  check(`${t} the engine is WebKit at 1x`, at('dpr') === 1, at('dpr'))
  check(`${t} Rename from the keyboard opens the dialog `, at('row') === true && JSON.stringify(at('rename_open')) === JSON.stringify({ dialog: true, role: 'dialog' }), at('rename_open'))
  check(`${t} Escape closes the rename dialog and focus goes back to the row`, JSON.stringify(at('rename_escape')) === JSON.stringify({ gone: true, onRow: true }), at('rename_escape'))
  check(`${t} a click outside closes the rename dialog and focus goes back to the row`, JSON.stringify(at('rename_outside')) === JSON.stringify({ gone: true, onRow: true }), at('rename_outside'))
  check(`${t} Delete opens an alert dialog`, JSON.stringify(at('delete_open')) === JSON.stringify({ dialog: true, role: 'alertdialog' }), at('delete_open'))
  check(`${t} Escape closes the delete dialog and focus goes back to the row`, JSON.stringify(at('delete_escape')) === JSON.stringify({ gone: true, onRow: true }), at('delete_escape'))
  check(`${t} a click outside closes the delete dialog and focus goes back to the row`, JSON.stringify(at('delete_outside')) === JSON.stringify({ gone: true, onRow: true }), at('delete_outside'))
  check(`${t} the search palette opens`, JSON.stringify(at('search_open')) === JSON.stringify({ palette: true }), at('search_open'))
  check(`${t} Escape closes the palette and focus goes back to the Search button`, JSON.stringify(at('search_escape')) === JSON.stringify({ gone: true, onRail: true }), at('search_escape'))
  check(`${t} a click outside closes the palette and focus goes back to the Search button`, JSON.stringify(at('search_outside')) === JSON.stringify({ gone: true, onRail: true }), at('search_outside'))
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
