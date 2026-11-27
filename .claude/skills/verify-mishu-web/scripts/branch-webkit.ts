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

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: branch-webkit.ts <run-dir>   (a mock run)')
  process.exit(2)
}
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }

const dir = join(runDir, 'branch-webkit')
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  branch-webkit: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const BAR = '[data-testid="user-bar"]'
const steps = [
  { name: 'bar', click: '-', rects: [BAR, '[data-testid="msg-edit"]', '[data-testid="msg-rewind"]'], expect: [BAR] },
  { name: 'edit', click: '[data-testid="msg-edit"]', rects: ['[data-testid="user-editor"]', '[data-testid="edit-send"]'], expect: ['[data-testid="user-editor"]', '[data-testid="edit-send"]'] },
  { name: 'rewind', click: '[data-testid="msg-rewind"]', rects: ['[data-testid="rewind-dialog"]', '[data-testid="rewind-context"]', '[data-testid="dialog-confirm"]'], expect: ['[data-testid="rewind-dialog"]', '[data-testid="dialog-confirm"]'] },
]

for (const theme of ['light', 'dark']) {
  for (const step of steps) {
    const label = `${step.name} ${theme}`
    const url = `http://127.0.0.1:${String(port)}/?mock=1&theme=${theme}#/sessions/s-rewind`
    const out = join(dir, `${step.name}-${theme}.png`)
    const run = spawnSync(helper, [url, out, '1440', '900', BAR, step.click, ...step.rects], { encoding: 'utf8' })
    if (run.status !== 0) {
      check(`${label}: WebKit took the screenshot`, false, run.stderr)
      continue
    }
    const snapshot = JSON.parse(run.stdout) as Snapshot
    check(`${label}: painted at 1x`, snapshot.pixelsWide === snapshot.width, snapshot.pixelsWide / snapshot.width)
    for (const selector of step.expect) {
      const rect = snapshot.rects.find((candidate) => candidate.selector === selector)
      check(`${label}: ${selector} is laid out`, rect !== undefined && rect.right > rect.left && rect.bottom > rect.top, rect)
    }
  }
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
