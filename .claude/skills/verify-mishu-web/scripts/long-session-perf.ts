import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome } from './cdp.ts'
import { HOOK_SCRIPT, PAGE_SCRIPT } from './long-session-perf-page.ts'

const [runDir, outFile, rateArg, ...ids] = process.argv.slice(2)
if (runDir === undefined || outFile === undefined || rateArg === undefined || ids.length === 0) {
  console.error('usage: long-session-perf.ts <real-or-built-run-dir> <out.json> <cpu-throttle-rate> <session-id>...   (COUNTS=1 counts renders per keystroke, needs a dev build)')
  process.exit(2)
}
const counts = process.env['COUNTS'] === '1'
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }
const base = `http://127.0.0.1:${String(port)}/`
const TEXT = 'the quick brown fox jumps over'
const browser = await launchChrome({ pidFile: join(runDir, 'chrome-perf.pid') })
const { page } = browser

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN
const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)] ?? NaN
const round = (n: number) => Math.round(n * 10) / 10

async function metrics(): Promise<Record<string, number>> {
  const { metrics: list } = (await page.send('Performance.getMetrics')) as { metrics: { name: string; value: number }[] }
  return Object.fromEntries(list.map((m) => [m.name, m.value]))
}

interface Frame { t: number; top: number; height: number; client: number; rows: number; hash: string }
interface Switched { frames: Frame[]; clickBlockedMs: number; commits: number; renders: number; commitMs: number; after: { dom: number; transcriptDom: number; rows: number } }

function summariseSwitch(s: Switched, id: string) {
  const { frames } = s
  const key = (f: Frame) => `${String(f.top)},${String(f.height)},${String(f.rows)}`
  let settledAt = frames.length - 1
  while (settledAt > 0 && key(frames[settledAt - 1] as Frame) === key(frames[frames.length - 1] as Frame)) settledAt -= 1
  const target = frames.find((f) => f.hash.includes(id) && f.height > 0)
  const tops = new Set(frames.filter((f) => f.height > 0).map((f) => f.top))
  let gap = 0
  for (let i = 1; i < frames.length; i++) gap = Math.max(gap, (frames[i] as Frame).t - (frames[i - 1] as Frame).t)
  const last = frames[frames.length - 1] as Frame
  return {
    firstRowsMs: round(target?.t ?? NaN),
    settledMs: round((frames[settledAt] as Frame).t),
    clickBlockedMs: round(s.clickBlockedMs),
    distinctScrollTops: tops.size,
    firstScrollTop: target?.top ?? NaN,
    finalScrollTop: last.top,
    atEnd: Math.abs(last.top + last.client - last.height) <= 2,
    worstFrameGapMs: round(gap),
    commits: s.commits,
    commitMs: round(s.commitMs),
    rowsMounted: s.after.rows,
    transcriptDom: s.after.transcriptDom,
  }
}

const out: Record<string, unknown> = { rate: Number(rateArg), counts, sessions: {} as Record<string, unknown>, switches: [] as unknown[] }
try {
  await page.send('Performance.enable')
  await page.send('Emulation.setCPUThrottlingRate', { rate: Number(rateArg) })
  if (counts) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK_SCRIPT })
  for (const id of ids) {
    await page.goto('about:blank')
    console.error("open", id)
    const opened = Date.now()
    await page.goto(`${base}#/sessions/${id}`)
    await page.waitFor('(document.querySelector(\'[data-testid="transcript"]\')?.getElementsByTagName(\'*\').length ?? 0) > 20', 120_000)
    await page.eval(PAGE_SCRIPT)
    const size = await page.eval<{ dom: number; transcriptDom: number; rows: number }>('window.__lsp.settle(2500, 120000)')
    const loadMs = Date.now() - opened
    await page.send('HeapProfiler.collectGarbage')
    await sleep(500)
    const heap = (await metrics())['JSHeapUsedSize'] ?? NaN
    await page.waitForSelector('[data-testid="composer"] textarea', 20_000)
    const typingBefore = await metrics()
    const typed = await page.eval<{ latencies: number[]; commitsPerKey: number[] }>(`window.__lsp.typing(${JSON.stringify(TEXT)})`)
    const typingAfter = await metrics()
    const perKey = (name: string) => round((((typingAfter[name] ?? 0) - (typingBefore[name] ?? 0)) * 1000) / TEXT.length)
    const lat = typed.latencies.slice(1)
    const before = await metrics()
    const idle = await page.eval<{ mutations: number; commits: number }>('window.__lsp.idle(5000)')
    const after = await metrics()
    const delta = (name: string) => round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000)
    const entry: Record<string, unknown> = {
      loadMs, size, heapMB: round(heap / 1048576),
      keystroke: { medianMs: round(median(lat)), p95Ms: round(p95(lat)), maxMs: round(Math.max(...lat)), n: lat.length, perKeyScriptMs: perKey('ScriptDuration'), perKeyLayoutMs: perKey('LayoutDuration'), perKeyRecalcMs: perKey('RecalcStyleDuration'), perKeyTaskMs: perKey('TaskDuration'), commitsPerKeyMedian: median(typed.commitsPerKey) },
      idle5s: { ...idle, scriptMs: delta('ScriptDuration'), taskMs: delta('TaskDuration'), layouts: (after['LayoutCount'] ?? 0) - (before['LayoutCount'] ?? 0), recalcs: (after['RecalcStyleCount'] ?? 0) - (before['RecalcStyleCount'] ?? 0) },
    }
    if (counts) {
      await page.eval('(() => { const h = window.__lspHook; h.names = {}; h.renders = 0; h.counting = true })()')
      await page.eval(`window.__lsp.typing(${JSON.stringify(TEXT)})`)
      const samples = await page.eval<string[]>('window.__lspHook.samples')
      console.error('commit samples', JSON.stringify(samples.slice(0, 12)))
      const names = await page.eval<Record<string, number>>('(() => { const h = window.__lspHook; h.counting = false; h.samples = []; return h.names })()')
      const per = Object.entries(names).map(([name, n]) => [name, n / TEXT.length] as const).sort((a, b) => b[1] - a[1])
      entry['rendersPerKeystroke'] = { total: round(per.reduce((sum, [, n]) => sum + n, 0)), top: per.slice(0, 14) }
      await page.eval('(() => { const h = window.__lspHook; h.names = {}; h.renders = 0; h.counting = true })()')
      const idleCounted = await page.eval<{ commits: number }>('window.__lsp.idle(5000)')
      const idleNames = await page.eval<Record<string, number>>('(() => { const h = window.__lspHook; h.counting = false; return h.names })()')
      entry['idleRenders5s'] = { commits: idleCounted.commits, top: Object.entries(idleNames).sort((a, b) => b[1] - a[1]).slice(0, 14) }
    }
    ;(out['sessions'] as Record<string, unknown>)[id] = entry
    console.log(id, JSON.stringify(entry))
  }
  await page.goto('about:blank')
  await page.goto(`${base}#/new`)
  await page.waitForSelector('[data-testid="session-row"]', 30_000)
  await page.eval(PAGE_SCRIPT)
  const order = [...ids, ...ids]
  for (const [i, id] of order.entries()) {
    await page.eval('window.__lsp.sleep(800)')
    const before = await metrics()
    const switched = await page.eval<Switched>(`window.__lsp.switchTo(${JSON.stringify(id)}, 6000)`)
    const after = await metrics()
    const summary = { id, visit: i < ids.length ? 'first' : 'revisit', ...summariseSwitch(switched, id), taskMs: round(((after['TaskDuration'] ?? 0) - (before['TaskDuration'] ?? 0)) * 1000), scriptMs: round(((after['ScriptDuration'] ?? 0) - (before['ScriptDuration'] ?? 0)) * 1000) }
    ;(out['switches'] as unknown[]).push(summary)
    console.log('switch', JSON.stringify(summary))
  }
} finally {
  browser.stop()
  rmSync(join(runDir, 'chrome-perf.pid'), { force: true })
}
mkdirSync(join(outFile, '..'), { recursive: true })
writeFileSync(outFile, JSON.stringify(out, null, 2))
