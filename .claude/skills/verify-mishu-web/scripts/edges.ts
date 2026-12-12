import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodePng } from '../../../../scripts/verify/png.ts'
import type { Raster } from '../../../../scripts/verify/png.ts'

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
  readonly hash: string
  readonly wait: string
  readonly click: string
  readonly boxes: string
}

const CASES: readonly Case[] = [
  { name: 'plugins', hash: '#/plugins', wait: '[data-testid="plugin-row"]', click: '-', boxes: '[data-testid="plugin-row"]' },
  { name: 'settings-skills', hash: '#/settings/skills', wait: '[data-testid="skill-sources"]', click: 'scroll:input[aria-label="Tool calls before a review"]', boxes: 'input[aria-label="Tool calls before a review"], input[aria-label="SKILL.md body limit"], input[aria-label="References file limit"]' },
  { name: 'settings-sources', hash: '#/settings/skills', wait: '[data-testid="skill-sources"]', click: 'scroll:input[aria-label="Sync every N hours"]', boxes: 'input[aria-label="Sync every N hours"]' },
]

// The snapshot window sits off screen, so its CSS animations never advance and an overlay that fades in stays at its first frame.
const STILL = "document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important }'; document.head.append(style) })"

const MIN_DIFFERENCE = 12
const INSET_DEVICE_PIXELS = 4
const SAMPLE_AT = 0.2

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: edges.ts <mock-run-dir>')
  process.exit(2)
}
const { port, mode } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number; mode: string }
if (mode !== 'mock') {
  console.error('edges.ts needs a mock run: the cards come from the mock backend')
  process.exit(2)
}

const dir = join(runDir, 'edges')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-snap')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-snap.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}

const difference = (a: readonly number[], b: readonly number[]) => Math.abs((a[0] ?? 0) - (b[0] ?? 0)) + Math.abs((a[1] ?? 0) - (b[1] ?? 0)) + Math.abs((a[2] ?? 0) - (b[2] ?? 0))

function sides(raster: Raster, rect: Rect, scale: number) {
  const inset = INSET_DEVICE_PIXELS
  const cx = Math.round((rect.left + (rect.right - rect.left) * SAMPLE_AT) * scale)
  const cy = Math.round(((rect.top + rect.bottom) / 2) * scale)
  const top = Math.round(rect.top * scale)
  const bottom = Math.round(rect.bottom * scale) - 1
  const left = Math.round(rect.left * scale)
  const right = Math.round(rect.right * scale) - 1
  return {
    top: difference(raster.pixel(cx, top), raster.pixel(cx, top + inset)),
    bottom: difference(raster.pixel(cx, bottom), raster.pixel(cx, bottom - inset)),
    left: difference(raster.pixel(left, cy), raster.pixel(left + inset, cy)),
    right: difference(raster.pixel(right, cy), raster.pixel(right - inset, cy)),
  }
}

const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  edges: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

for (const theme of ['light', 'dark']) {
  for (const c of CASES) {
    const image = join(dir, `${c.name}-${theme}.png`)
    const url = `http://127.0.0.1:${String(port)}/?mock=1&theme=${theme}${c.hash}`
    const run = spawnSync(helper, [url, image, '1440', '900', c.wait, c.click, c.boxes], { encoding: 'utf8', env: { ...process.env, MISHU_SNAP_SCRIPT: STILL } })
    if (run.status !== 0) {
      check(`${c.name} ${theme}: WebKit took the screenshot`, false, run.stderr)
      continue
    }
    const snapshot = JSON.parse(run.stdout) as Snapshot
    const scale = snapshot.pixelsWide / snapshot.width
    const raster = decodePng(readFileSync(image))
    check(`${c.name} ${theme}: found cards to measure at device scale ${String(scale)}`, snapshot.rects.length > 0, snapshot.rects.length)
    snapshot.rects.forEach((rect, index) => {
      if (rect.bottom > 900 || rect.top < 0) {
        check(`${c.name} ${theme} card ${String(index + 1)}: on screen`, false, rect)
        return
      }
      const measured = sides(raster, rect, scale)
      for (const side of ['top', 'bottom', 'left', 'right'] as const) {
        check(`${c.name} ${theme} card ${String(index + 1)}: the ${side} edge differs from the fill`, measured[side] >= MIN_DIFFERENCE, measured)
      }
    })
  }
}

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
