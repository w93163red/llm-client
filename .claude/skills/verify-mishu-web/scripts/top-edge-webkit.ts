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

const SHELL_BRIDGE = "Object.defineProperty(window, 'webkit', { value: { messageHandlers: { external: { postMessage: () => {} } } }, configurable: true })"
const HIDE = 'button[aria-label="Hide sidebar"]'
const RAIL_BUTTON = 'nav[aria-label=App] button'
const BRAND = 'aside[aria-label=Sessions] > div:nth-child(2)'
const SEARCH = 'aside[aria-label=Sessions] [data-slot="input-group"]'
const SHOW = 'button[aria-label="Show sidebar"]'

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: top-edge-webkit.ts <run-dir>')
  process.exit(2)
}
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }

const dir = join(runDir, 'top-edge-webkit')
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  top-edge-webkit: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const top = (snapshot: Snapshot, selector: string): number | undefined => snapshot.rects.find((rect) => rect.selector === selector)?.top

for (const shell of [false, true]) {
  const where = shell ? 'shell' : 'browser'
  for (const theme of ['light', 'dark']) {
    for (const collapsed of [false, true]) {
      const state = collapsed ? 'collapsed' : 'open'
      const label = `${where} ${theme} ${state}`
      const url = `http://127.0.0.1:${String(port)}/?mock=1&theme=${theme}`
      const out = join(dir, `${where}-${theme}-${state}.png`)
      const run = spawnSync(helper, [url, out, '1440', '900', HIDE, collapsed ? HIDE : '-', RAIL_BUTTON, BRAND, SEARCH, SHOW], {
        encoding: 'utf8',
        env: { ...process.env, ...(shell ? { MISHU_SNAP_SCRIPT: SHELL_BRIDGE } : {}) },
      })
      if (run.status !== 0) {
        check(`${label}: WebKit took the screenshot`, false, run.stderr)
        continue
      }
      const snapshot = JSON.parse(run.stdout) as Snapshot
      check(`${label}: painted at 1x`, snapshot.pixelsWide === snapshot.width, snapshot.pixelsWide / snapshot.width)
      check(`${label}: the rail's first button is ${shell ? '60' : '8'}px from the top`, top(snapshot, RAIL_BUTTON) === (shell ? 60 : 8), top(snapshot, RAIL_BUTTON))
      if (!collapsed) {
        check(`${label}: the brand row starts ${shell ? '52' : '0'}px down`, top(snapshot, BRAND) === (shell ? 52 : 0), top(snapshot, BRAND))
        check(`${label}: the search field sits ${shell ? '132' : '96'}px down`, top(snapshot, SEARCH) === (shell ? 132 : 96), top(snapshot, SEARCH))
      }
    }
  }
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
