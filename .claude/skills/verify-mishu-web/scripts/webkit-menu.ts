import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WIDTH = 1440
const HEIGHT = 900
const ROW = '[data-testid="session-row"][data-session-id="s-jitter"] button'
const MENU = '[data-testid="context-menu"]'
const COUNT = `document.querySelectorAll('${MENU}').length`
const FIRST_ITEMS = `[...document.querySelector('${MENU}').querySelectorAll('[role=menuitem]')].map((el) => el.textContent)`

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: webkit-menu.ts <mock-run-dir>')
  process.exit(2)
}
const { port, mode } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number; mode: string }
if (mode !== 'mock') {
  console.error('webkit-menu.ts needs a mock run')
  process.exit(2)
}

const dir = join(runDir, 'webkit-menu')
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  webkit-menu: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

for (const theme of ['light', 'dark']) {
  const shot = (name: string) => `shot:${join(dir, `${name}-${theme}.png`)}`
  const steps = [
    'eval:dpr=window.devicePixelRatio',
    `rightclick:${ROW}`,
    `eval:row_menus=${COUNT}`,
    `eval:row_items=${FIRST_ITEMS}`,
    `eval:row_ring=(() => { const m = document.querySelector('${MENU}'); return { shadow: getComputedStyle(m).boxShadow, hairline: getComputedStyle(document.documentElement).getPropertyValue('--hairline').trim() } })()`,
    'native:row_native',
    shot('row-menu'),
    'key:escape',
    `eval:row_closed=${COUNT}`,
    'rightclick:textarea[aria-label="Message"]',
    `eval:composer_menus=${COUNT}`,
    'native:composer_native',
    'rightclick:main header@150,0',
    `eval:blank_menus=${COUNT}`,
    'native:blank_native',
    'rightclick:[data-testid="assistant-text"]',
    `eval:message_menus=${COUNT}`,
    `eval:message_items=${FIRST_ITEMS}`,
    'native:message_native',
    shot('message-menu'),
    'key:escape',
    `eval:focus=(() => { const b = document.querySelector('${ROW}'); b.focus(); return document.activeElement === b })()`,
    'key:shift-f10',
    `eval:kb_menus=${COUNT}`,
    `eval:kb_focus=document.activeElement?.getAttribute('data-testid')`,
    'key:down',
    `eval:kb_second=document.activeElement?.getAttribute('data-testid')`,
    shot('keyboard-menu'),
    'key:escape',
    `eval:kb_closed=({ menus: ${COUNT}, onRow: document.activeElement === document.querySelector('${ROW}') })`,
    `eval:tab=(document.querySelector('[data-testid="panel-tab-tasks"]').click(), true)`,
    'wait:600',
    'rightclick:[data-testid="task-row"]@140,0',
    `eval:right=(() => { const m = document.querySelector('${MENU}'); const r = m.getBoundingClientRect(); return { right: r.right, flipX: m.getAttribute('data-flipped-x') } })()`,
    'native:right_native',
    shot('menu-at-right-edge'),
    'key:escape',
    'rightclick:[data-testid="active-row"][data-session-id="s-ci"]',
    `eval:bottom=(() => { const m = document.querySelector('${MENU}'); const r = m.getBoundingClientRect(); return { bottom: r.bottom, flipY: m.getAttribute('data-flipped-y') } })()`,
    'native:bottom_native',
    shot('menu-at-bottom-edge'),
  ]
  const url = `http://127.0.0.1:${String(port)}/?mock=1&theme=${theme}#/sessions/s-fix-flaky`
  const run = spawnSync(helper, [url, String(WIDTH), String(HEIGHT), '[data-testid="session-row"]', ...steps], { encoding: 'utf8', timeout: 120_000 })
  if (run.status !== 0) {
    check(`${theme}: WebKit ran every step`, false, run.stderr)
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
  check(`${t} a real right click on a session row opens our menu and no native menu`, at('row_menus') === 1 && JSON.stringify(at('row_native')) === '[]', [at('row_menus'), at('row_native')])
  check(`${t} the row menu lists Open to Delete`, JSON.stringify(at('row_items')) === JSON.stringify(['Open', 'Rename…', 'Copy session ID', 'Copy working folder', 'Stop the running turn', 'Ask another agent…', 'Delete…']), at('row_items'))
  const ring = at('row_ring') as { shadow: string; hairline: string }
  check(`${t} the menu ring is as wide as --hairline resolves to (${ring.hairline})`, ring.shadow.includes(`0px 0px 0px ${ring.hairline}`), ring)
  check(`${t} Escape closes it`, at('row_closed') === 0, at('row_closed'))
  const composerNative = at('composer_native') as string[][]
  check(`${t} a real right click in the composer opens the native menu (Cut, Copy, Paste) and none of ours`, at('composer_menus') === 0 && composerNative.length === 1 && ['Cut', 'Copy', 'Paste'].every((name) => composerNative[0]?.includes(name)), [at('composer_menus'), composerNative])
  check(`${t} blank space opens no native menu and none of ours`, at('blank_menus') === 0 && JSON.stringify(at('blank_native')) === '[]', [at('blank_menus'), at('blank_native')])
  check(`${t} a message opens our message menu and no native menu`, at('message_menus') === 1 && JSON.stringify(at('message_native')) === '[]' && JSON.stringify(at('message_items')) === JSON.stringify(['Copy message', 'Quote in the composer', 'Ask another agent…', 'Send message…']), [at('message_menus'), at('message_native'), at('message_items')])
  check(`${t} Shift+F10 on the focused row opens the menu with the first item focused, ArrowDown moves on`, at('focus') === true && at('kb_menus') === 1 && at('kb_focus') === 'menu-item-open' && at('kb_second') === 'menu-item-rename', [at('kb_menus'), at('kb_focus'), at('kb_second')])
  check(`${t} Escape closes it and focus goes back to the row`, JSON.stringify(at('kb_closed')) === JSON.stringify({ menus: 0, onRow: true }), at('kb_closed'))
  const right = at('right') as { right: number; flipX: string | null }
  const bottom = at('bottom') as { bottom: number; flipY: string | null }
  check(`${t} a menu opened near the right edge flips left and stays inside the window`, right.flipX === 'true' && right.right <= WIDTH - 8 && JSON.stringify(at('right_native')) === '[]', right)
  check(`${t} a menu opened near the bottom edge flips up and stays inside the window`, bottom.flipY === 'true' && bottom.bottom <= HEIGHT - 8 && JSON.stringify(at('bottom_native')) === '[]', bottom)
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
