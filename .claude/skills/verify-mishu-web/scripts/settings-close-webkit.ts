import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Rect {
  readonly selector: string
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

interface Snapshot {
  readonly pixelsWide: number
  readonly width: number
  readonly rects: readonly Rect[]
}

interface Case {
  readonly name: string
  readonly mocked: boolean
  readonly hash: string
  readonly wait: string
  readonly click: string
}

// The snapshot window sits off screen, so its CSS animations never advance and an overlay that fades in stays at its first frame.
const STILL = "document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important }'; document.head.append(style) })"

const CLOSE = 'button[aria-label="Close"]'
const INTERACTIVE = '[data-testid="settings-page"] :is(button, a[href], input, select, textarea, [role="switch"], [role="radio"])'
const PAGE = '[data-testid="settings-page"]'
const SYNC_ALL = '[data-testid="sync-all"]'
const SYNC_ALL_TO_TOP = `start:${SYNC_ALL}`
const AGENT_FOLDER = '[data-testid="agent-folder"]'

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: settings-close-webkit.ts <run-dir>')
  process.exit(2)
}
const { port, mode } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number; mode: string }

const CASES: readonly Case[] = [
  { name: 'general-top', mocked: true, hash: '#/settings/general', wait: PAGE, click: '-' },
  { name: 'skills-top', mocked: true, hash: '#/settings/skills', wait: PAGE, click: '-' },
  { name: 'skills-agent-folders', mocked: true, hash: '#/settings/skills', wait: AGENT_FOLDER, click: `scroll:${AGENT_FOLDER}` },
  { name: 'skills-sync-all-at-top', mocked: true, hash: '#/settings/skills', wait: SYNC_ALL, click: SYNC_ALL_TO_TOP },
  ...(mode === 'mock' ? [] : [{ name: 'writing-top', mocked: false, hash: '#/settings/writing', wait: PAGE, click: '-' }]),
]

const dir = join(runDir, 'settings-close-webkit')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-snap')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-snap.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}

const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  settings-close-webkit: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const meets = (a: Rect, b: Rect) => Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)

for (const theme of ['light', 'dark']) {
  for (const c of CASES) {
    const url = `http://127.0.0.1:${String(port)}/${c.mocked ? '?mock=1&' : '?'}theme=${theme}${c.hash}`
    const run = spawnSync(helper, [url, join(dir, `${c.name}-${theme}.png`), '1440', '900', c.wait, c.click, CLOSE, INTERACTIVE, SYNC_ALL], { encoding: 'utf8', env: { ...process.env, MISHU_SNAP_SCRIPT: STILL } })
    if (run.status !== 0) {
      check(`${c.name} ${theme}: WebKit took the screenshot`, false, run.stderr)
      continue
    }
    const snapshot = JSON.parse(run.stdout) as Snapshot
    check(`${c.name} ${theme}: the page is painted at 1x`, snapshot.pixelsWide === snapshot.width, snapshot.pixelsWide / snapshot.width)
    const close = snapshot.rects.find((rect) => rect.selector === CLOSE)
    const others = snapshot.rects.filter((rect) => rect.selector === INTERACTIVE)
    check(`${c.name} ${theme}: found the Close button and ${String(others.length)} controls`, close !== undefined && others.length > 0, snapshot.rects.length)
    if (c.click === SYNC_ALL_TO_TOP) {
      const sync = snapshot.rects.find((rect) => rect.selector === SYNC_ALL)
      const gap = sync === undefined || close === undefined ? undefined : sync.top - close.bottom
      check(`${c.name} ${theme}: Sync all sits at the top edge of the page, just under the Close button row`, gap !== undefined && gap >= 0 && gap < 40, gap)
    }
    const hits = close === undefined ? [] : others.filter((rect) => meets(rect, close))
    check(`${c.name} ${theme}: no control meets the Close button box`, hits.length === 0, hits)
  }
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
