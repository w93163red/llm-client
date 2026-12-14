import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { median, p95, round, summariseSwitch } from './long-session-perf-lib.ts'
import type { Switched } from './long-session-perf-lib.ts'
import { PAGE_SCRIPT } from './long-session-perf-page.ts'

const [runDir, outFile, ...ids] = process.argv.slice(2)
if (runDir === undefined || outFile === undefined || ids.length === 0) {
  console.error('usage: long-session-perf-webkit.ts <real-or-built-run-dir> <out.json> <session-id>...   (macOS, WKWebView, no CPU throttle)')
  process.exit(2)
}
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }
const base = `http://127.0.0.1:${String(port)}/`
const dir = join(runDir, 'long-session-perf-webkit')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-menu')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-menu.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}
const TEXT = 'the quick brown fox jumps over'

function run(url: string, wait: string, steps: string[]): Map<string, unknown> {
  const result = spawnSync(helper, [url, '1440', '900', wait, ...steps], { encoding: 'utf8', timeout: 300_000, env: { ...process.env, WEBKIT_VISIBLE: '1' } })
  if (result.status !== 0) throw new Error(`webkit helper failed: ${result.stderr}`)
  const out = new Map<string, unknown>()
  for (const line of result.stdout.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) out.set(line.slice(0, eq), JSON.parse(line.slice(eq + 1)) as unknown)
  }
  return out
}
const pings = (seconds: number) => Array.from({ length: seconds }, (_, i) => ['wait:1000', `eval:ping${String(i)}=1`]).flat()
const start = (label: string, expression: string) => `eval:${label}=(${expression}.then((value) => { window.__out_${label} = value }, (error) => { window.__out_${label} = { error: String(error) } }), 1)`
const read = (label: string) => `eval:r_${label}=window.__out_${label}`

const out: Record<string, unknown> = { engine: 'WebKit (WKWebView), no CPU throttle', sessions: {}, switches: [] as unknown[] }
const order = [...ids, ...ids]
const steps: string[] = [`eval:install=${PAGE_SCRIPT}`]
for (const id of ids) {
  const tag = id.slice(0, 8)
  steps.push(
    `eval:go_${tag}=(location.hash = '#/sessions/${id}', 1)`,
    ...pings(6),
    start(`settle_${tag}`, 'window.__lsp.settle(2500, 60000)'),
    ...pings(5),
    read(`settle_${tag}`),
    start(`typing_${tag}`, `window.__lsp.typing(${JSON.stringify(TEXT)})`),
    ...pings(7),
    read(`typing_${tag}`),
    start(`idle_${tag}`, 'window.__lsp.idle(5000)'),
    ...pings(7),
    read(`idle_${tag}`),
  )
}
order.forEach((id, i) => {
  steps.push('wait:800', start(`s${String(i)}`, `window.__lsp.switchTo(${JSON.stringify(id)}, 5000)`), ...pings(11), read(`s${String(i)}`))
})
const got = run(`${base}#/new`, '[data-testid="session-row"]', steps)
for (const id of ids) {
  const tag = id.slice(0, 8)
  const typed = got.get(`r_typing_${tag}`) as { latencies?: number[]; syncs?: number[] } | null
  if (typed?.latencies === undefined) throw new Error(`typing in ${id} gave ${JSON.stringify(typed)} after settle ${JSON.stringify(got.get(`r_settle_${tag}`))}`)
  const lat = typed.latencies.slice(1)
  const entry = { size: got.get(`r_settle_${tag}`), keystroke: { syncPerKeyMs: round((typed.syncs ?? []).reduce((sum, ms) => sum + ms, 0) / Math.max(1, (typed.syncs ?? []).length)), medianMs: round(median(lat)), p95Ms: round(p95(lat)), maxMs: round(Math.max(...lat)), n: lat.length }, idle5s: got.get(`r_idle_${tag}`) }
  ;(out['sessions'] as Record<string, unknown>)[id] = entry
  console.log(id, JSON.stringify(entry))
}
order.forEach((id, i) => {
  const result = got.get(`r_s${String(i)}`) as (Switched & { error?: string }) | null
  if (result === null || result.error !== undefined) throw new Error(`switch ${String(i)} to ${id} gave ${JSON.stringify(result)}`)
  const summary = { id, visit: i < ids.length ? 'first' : 'revisit', ...summariseSwitch(result, id) }
  ;(out['switches'] as unknown[]).push(summary)
  console.log('switch', JSON.stringify(summary))
})
mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, JSON.stringify(out, null, 2))
