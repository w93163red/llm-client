import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { storedSizes } from './resize-lib.ts'

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: resize-webkit.ts <real-or-built-run-dir>')
  process.exit(2)
}
const { port, mode, workspace, data } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number; mode: string; workspace: string; data: string }
if (mode === 'mock') {
  console.error('resize-webkit.ts needs a real or built run: the sizes must reach the server and come back')
  process.exit(2)
}

const dir = join(runDir, 'resize-webkit')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-menu')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-menu.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}

const base = `http://127.0.0.1:${String(port)}/`
const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  resize-webkit: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const post = (path: string, body: unknown) => fetch(`${base}api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

const HANDLE = (id: string) => `[data-resize-id="${id}"]`
const SIDEBAR = HANDLE('sidebar')
const PANEL = HANDLE('panel')
const ACTIVE = HANDLE('active')
const TERMINAL = HANDLE('terminal')

// One object with every size the script reads, so each step is a single eval.
const GEOMETRY = `(() => {
  const box = (s) => { const e = document.querySelector(s); if (e === null) return null; const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
  const now = (id) => Number(document.querySelector('[data-resize-id="' + id + '"]')?.getAttribute('aria-valuenow') ?? NaN)
  return {
    dpr: window.devicePixelRatio, inner: innerWidth,
    sidebar: box('aside[aria-label="Sessions"]')?.w, panel: box('[data-testid="side-panel"]')?.w, main: box('main')?.w,
    active: box('[data-testid="active-list"]')?.h, terminal: box('[data-testid="terminal-panel"]')?.h ?? null,
    now: { sidebar: now('sidebar'), panel: now('panel'), active: now('active'), terminal: now('terminal') },
  }
})()`
const LINE = (id: string) => `getComputedStyle(document.querySelector('${HANDLE(id)}'), '::after').backgroundColor`
const FOCUS = (id: string) => `(() => { const h = document.querySelector('${HANDLE(id)}'); h.focus(); return { focused: document.activeElement === h, visible: h.matches(':focus-visible'), line: ${LINE(id)} } })()`
const FOCUS_NOW = (id: string) => `(() => { const h = document.querySelector('${HANDLE(id)}'); return { focused: document.activeElement === h, visible: h.matches(':focus-visible'), line: ${LINE(id)} } })()`
const OPEN_TERMINAL = `(() => { if (document.querySelector('[data-testid="terminal-panel"]') === null) document.querySelector('[data-testid="rail-terminal"]').click(); return true })()`

interface Geometry {
  readonly dpr: number
  readonly inner: number
  readonly sidebar: number
  readonly panel: number
  readonly main: number
  readonly active: number
  readonly terminal: number | null
  readonly now: Readonly<Record<'sidebar' | 'panel' | 'active' | 'terminal', number>>
}

interface Run {
  readonly out: Map<string, unknown>
  readonly status: number
  readonly stderr: string
}

function webkit(url: string, wait: string, steps: readonly string[], env: Record<string, string> = {}): Run {
  const run = spawnSync(helper, [url, '1440', '900', wait, ...steps], { encoding: 'utf8', timeout: 180_000, env: { ...process.env, ...env } })
  const out = new Map<string, unknown>()
  for (const line of run.stdout.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) out.set(line.slice(0, eq), JSON.parse(line.slice(eq + 1)) as unknown)
  }
  return { out, status: run.status ?? 1, stderr: run.stderr }
}

const near = (a: number, b: number, slack = 1) => Math.abs(a - b) <= slack
const geometry = (run: Run, key: string) => run.out.get(key) as Geometry

await Promise.all(['sidebar', 'panel', 'active', 'terminal', 'peek', 'settingsNav', 'paperRuns'].map((id) => post('/layout', { id, size: null })))
const created = (await (await post('/sessions', { agent: 'fake', cwd: workspace })).json()) as { id: string }
for (const name of ['alpha', 'beta', 'gamma']) {
  const made = (await (await post('/sessions', { agent: 'fake', cwd: workspace })).json()) as { id: string }
  await post(`/sessions/${made.id}/prompt`, { text: `${name} done` })
}
await sleep(3000)
const sessionUrl = (theme: string) => `${base}?theme=${theme}#/sessions/${encodeURIComponent(created.id)}`

for (const dpr of [1, 2]) {
  for (const theme of ['light', 'dark']) {
    await Promise.all(['sidebar', 'panel', 'active', 'terminal'].map((id) => post('/layout', { id, size: null })))
    const tag = `${theme} ${String(dpr)}x`
    const file = (name: string) => join(dir, `${theme}-${String(dpr)}x-${name}.png`)
    const env = { WEBKIT_DPR: String(dpr) }
    const url = sessionUrl(theme)
    const at = (label: string) => `${tag}: ${label}`

    // Launch 1: a fresh WKWebView drags the four handles, with real mouse events, and reloads.
    const first = webkit(url, SIDEBAR, [
      `eval:rest=${GEOMETRY}`,
      `shot:${file('rest')}`,
      `eval:open=${OPEN_TERMINAL}`,
      'wait:900',
      `drag:${SIDEBAR}@60,0`,
      `eval:sidebar_dragged=${GEOMETRY}`,
      `drag:${PANEL}@-50,0`,
      `eval:panel_dragged=${GEOMETRY}`,
      `drag:${ACTIVE}@0,-60`,
      `eval:active_dragged=${GEOMETRY}`,
      `drag:${TERMINAL}@0,-60`,
      `eval:terminal_dragged=${GEOMETRY}`,
      `shot:${file('dragged')}`,
      'wait:800',
      `reload:${SIDEBAR}`,
      'wait:1200',
      `eval:reloaded=${GEOMETRY}`,
      `shot:${file('reloaded')}`,
    ], env)
    if (first.status !== 0) {
      check(at('WebKit ran the drag launch'), false, first.stderr)
      continue
    }
    const rest = geometry(first, 'rest')
    check(at(`the snapshot of the 1440 px window is ${String(1440 * dpr)} px wide`), first.out.get('shot') === `${String(1440 * dpr)}x${String(900 * dpr)}`, first.out.get('shot'))
    check(at(`the engine is WebKit and the page runs at a device scale factor of ${String(dpr)}`), rest.dpr === dpr, rest.dpr)
    const sidebarDragged = geometry(first, 'sidebar_dragged')
    check(at(`a real mouse drag of the sidebar handle moved the boundary 60 px (${String(rest.sidebar)} to ${String(sidebarDragged.sidebar)})`), near(sidebarDragged.sidebar, rest.sidebar + 60) && near(sidebarDragged.now.sidebar, sidebarDragged.sidebar), [rest, sidebarDragged])
    const panelDragged = geometry(first, 'panel_dragged')
    check(at(`dragging the panel handle 50 px left grew the panel by 50 px (${String(rest.panel)} to ${String(panelDragged.panel)})`), near(panelDragged.panel, rest.panel + 50) && near(panelDragged.now.panel, panelDragged.panel), [rest, panelDragged])
    const activeDragged = geometry(first, 'active_dragged')
    check(at(`dragging the Active list handle 60 px up grew it by 60 px (${String(rest.active)} to ${String(activeDragged.active)})`), near(activeDragged.active, rest.active + 60) && near(activeDragged.now.active, activeDragged.active), [rest, activeDragged])
    const terminalDragged = geometry(first, 'terminal_dragged')
    check(at(`the terminal dock (${String(terminalDragged.terminal)} px) came out 60 px taller than the default 300 and aria-valuenow agrees`), terminalDragged.terminal !== null && near(terminalDragged.terminal, 360) && near(terminalDragged.now.terminal, 360), terminalDragged)
    const reloaded = geometry(first, 'reloaded')
    check(at('after a reload in the same web view the four sizes are the dragged ones'), near(reloaded.sidebar, terminalDragged.sidebar) && near(reloaded.panel, terminalDragged.panel) && near(reloaded.active, terminalDragged.active) && reloaded.terminal !== null && near(reloaded.terminal, 360), [terminalDragged, reloaded])
    const stored = storedSizes(data)
    check(at('layout.json holds the four sizes'), stored !== null && stored.sidebar === terminalDragged.sidebar && stored.panel === terminalDragged.panel && stored.terminal === 360 && stored.active === terminalDragged.active, stored)

    // Launch 2: a new web view is a new origin and storage, as the macOS app has at each launch. The sizes come from the server.
    const second = webkit(url, SIDEBAR, [
      'wait:1200',
      `eval:fresh=${GEOMETRY}`,
      `shot:${file('relaunched')}`,
      `dblclick:${SIDEBAR}`,
      `dblclick:${PANEL}`,
      `dblclick:${ACTIVE}`,
      `dblclick:${TERMINAL}`,
      `eval:reset=${GEOMETRY}`,
      `eval:to_panel=${FOCUS('panel')}`,
      'key:shift-tab',
      `eval:focus=${FOCUS_NOW('sidebar')}`,
      'key:right',
      `eval:right=${GEOMETRY}`,
      'key:shift-right',
      `eval:shift_right=${GEOMETRY}`,
      'key:left',
      'key:shift-left',
      `eval:back=${GEOMETRY}`,
      'key:home',
      `eval:home=${GEOMETRY}`,
      'key:end',
      `eval:end=${GEOMETRY}`,
      'key:enter',
      `eval:enter=${GEOMETRY}`,
      `eval:focus_terminal=${FOCUS('terminal')}`,
      'key:down',
      `eval:terminal_down=${GEOMETRY}`,
      'key:up',
      `eval:terminal_up=${GEOMETRY}`,
      `shot:${file('focus')}`,
    ], env)
    if (second.status !== 0) {
      check(at('WebKit ran the relaunch'), false, second.stderr)
      continue
    }
    const fresh = geometry(second, 'fresh')
    check(at('a relaunched web view shows the saved sizes, so they live on the server and not in the page'), near(fresh.sidebar, terminalDragged.sidebar) && near(fresh.panel, terminalDragged.panel) && near(fresh.active, terminalDragged.active) && fresh.terminal !== null && near(fresh.terminal, 360), [terminalDragged, fresh])
    const reset = geometry(second, 'reset')
    check(at(`a double click on each handle resets it (sidebar ${String(reset.sidebar)}, panel ${String(reset.panel)}, active ${String(reset.active)}, terminal ${String(reset.terminal)})`), near(reset.sidebar, 280) && near(reset.panel, 380) && near(reset.active, rest.active) && reset.terminal !== null && near(reset.terminal, 300), reset)
    const focus = second.out.get('focus') as { focused: boolean; visible: boolean; line: string }
    // :focus-visible never matches in this offscreen WKWebView, even after Shift+Tab, so the drawn focus line is checked in Chrome only.
    check(at('the sidebar handle holds keyboard focus, and the arrow keys below act on it'), focus.focused, focus)
    const right = geometry(second, 'right')
    check(at(`ArrowRight moves the boundary 8 px (${String(right.sidebar)})`), near(right.sidebar, 288) && near(right.now.sidebar, 288), right)
    check(at('Shift+ArrowRight adds 32 px, and Left and Shift+Left take them back'), near(geometry(second, 'shift_right').sidebar, 320) && near(geometry(second, 'back').sidebar, 280), [geometry(second, 'shift_right').sidebar, geometry(second, 'back').sidebar])
    check(at('Home goes to the minimum of 200, End to the maximum of 480'), near(geometry(second, 'home').sidebar, 200) && near(geometry(second, 'end').sidebar, 480), [geometry(second, 'home').sidebar, geometry(second, 'end').sidebar])
    check(at('Enter resets to 280'), near(geometry(second, 'enter').sidebar, 280), geometry(second, 'enter').sidebar)
    const down = geometry(second, 'terminal_down')
    check(at(`ArrowDown on the terminal handle moves its top edge down 8 px, so the dock shrinks (${String(reset.terminal)} to ${String(down.terminal)}), and ArrowUp restores it`), down.terminal !== null && near(down.terminal, 292) && near(geometry(second, 'terminal_up').terminal ?? 0, 300), [down.terminal, geometry(second, 'terminal_up').terminal])
    check(at('the main column stays at least 360 px'), [reset, right, geometry(second, 'end')].every((g) => g.main >= 359), [reset.main, right.main, geometry(second, 'end').main])
  }
  await Promise.all(['sidebar', 'panel', 'active', 'terminal'].map((id) => post('/layout', { id, size: null })))
}

// Launch 3: the page inside a WKWebView with the shell's bridge. A press 6 px under the top edge, where the title row is a drag region, must reach the handle.
// The shell asks for a window drag on a mousemove with buttons=1, and WebKit reports buttons=0 for the events a script sends it, so no wails:drag can be provoked here.
// The press itself is what decides: the page arms a window drag only when the mousedown target computes --wails-draggable: drag.
const DOWNS = `(window.__downs = [], document.addEventListener('mousedown', (e) => window.__downs.push({ id: e.target.closest('[data-resize-id]')?.getAttribute('data-resize-id') ?? null, drag: getComputedStyle(e.target).getPropertyValue('--wails-draggable').trim(), detail: e.detail, button: e.button }), true), true)`
for (const theme of ['light', 'dark']) {
  const top = (selector: string) => `(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, 6); return { id: e?.closest('[data-resize-id]')?.getAttribute('data-resize-id') ?? null, drag: e === null ? '' : getComputedStyle(e).getPropertyValue('--wails-draggable').trim() } })()`
  const run = webkit(sessionUrl(theme), SIDEBAR, [
    'wait:600',
    `eval:shell=${'document.documentElement.dataset.shell'}`,
    'posts:ready',
    `eval:sidebar_top=${top(SIDEBAR)}`,
    `eval:panel_top=${top(PANEL)}`,
    `eval:install=${DOWNS}`,
    `dragfrom:${SIDEBAR}@0,-444@40,0`,
    'wait:300',
    `eval:sidebar_after=${GEOMETRY}`,
    `dragfrom:${PANEL}@0,-444@-40,0`,
    'wait:300',
    `eval:panel_after=${GEOMETRY}`,
    `dragfrom:${SIDEBAR}@-60,-444@30,0`,
    `dragfrom:${PANEL}@60,-444@30,0`,
    'wait:300',
    'eval:downs=window.__downs',
    `shot:${join(dir, `${theme}-1x-shell-top-edge.png`)}`,
  ], { WEBKIT_SHELL: '1' })
  const t = `${theme} shell`
  if (run.status !== 0) {
    check(`${t}: WebKit ran the top edge launch`, false, run.stderr)
    continue
  }
  check(`${t}: the page sees the shell bridge and tells it the page can take scripts`, run.out.get('shell') === 'macos' && JSON.stringify(run.out.get('ready')) === '["wails:runtime:ready"]', [run.out.get('shell'), run.out.get('ready')])
  const sidebarTop = run.out.get('sidebar_top') as { id: string | null; drag: string }
  const panelTop = run.out.get('panel_top') as { id: string | null; drag: string }
  check(`${t}: 6 px from the top edge, the element on the sidebar boundary is its handle, and it is no-drag`, sidebarTop.id === 'sidebar' && sidebarTop.drag === 'no-drag', sidebarTop)
  check(`${t}: 6 px from the top edge, the element on the panel boundary is its handle, and it is no-drag`, panelTop.id === 'panel' && panelTop.drag === 'no-drag', panelTop)
  check(`${t}: a press on the sidebar handle at 6 px and a 40 px drag resized the sidebar to ${String(geometry(run, 'sidebar_after').sidebar)}`, near(geometry(run, 'sidebar_after').sidebar, 320), geometry(run, 'sidebar_after').sidebar)
  check(`${t}: the same on the panel handle (${String(geometry(run, 'panel_after').panel)})`, near(geometry(run, 'panel_after').panel, 420), geometry(run, 'panel_after').panel)
  const downs = run.out.get('downs') as { id: string | null; drag: string; detail: number; button: number }[]
  check(`${t}: the mousedown on a handle at 6 px has the handle as its target, computes no-drag and so arms no window drag; the mousedown on the title row beside each computes drag`, downs.length === 4 && downs[0]?.id === 'sidebar' && downs[0].drag === 'no-drag' && downs[1]?.id === 'panel' && downs[1].drag === 'no-drag' && downs[2]?.id === null && downs[2].drag === 'drag' && downs[3]?.id === null && downs[3].drag === 'drag', downs)
  await post('/layout', { id: 'sidebar', size: null })
  await post('/layout', { id: 'panel', size: null })
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
