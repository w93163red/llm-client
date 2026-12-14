import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome } from './cdp.ts'

const [runDir, location, ...ignored] = process.argv.slice(2)
if (runDir === undefined || location === undefined) {
  console.error('usage: animation-composite.ts <run-dir> <path-and-hash> [ignored-animation-name...]   (traces 2.5 s of a loaded page and fails when a running CSS animation is not run by the compositor; for a mock run use "?mock=1#/sessions/s-fix-flaky")')
  process.exit(2)
}
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }
const browser = await launchChrome({ pidFile: join(runDir, 'chrome-composite.pid') })
const { page } = browser

interface TraceEvent { name: string; args?: { data?: Record<string, unknown> } }
const events: TraceEvent[] = []
const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

try {
  page.onEvent('Tracing.dataCollected', (params) => { events.push(...(params as { value: TraceEvent[] }).value) })
  const complete = new Promise<void>((resolve) => { page.onEvent('Tracing.tracingComplete', () => { resolve() }) })
  await page.send('Tracing.start', { categories: 'devtools.timeline,blink.animations', transferMode: 'ReportEvents' })
  await page.goto(`http://127.0.0.1:${String(port)}/${location}`)
  await page.waitFor('document.querySelector(\'[data-testid="transcript"]\') !== null', 20_000)
  await sleep(2500)
  await page.send('Tracing.end')
  await complete

  const names = new Map<string, string>()
  const running = new Set<string>()
  const failed = new Map<string, { reason: unknown; unsupported: unknown }>()
  for (const event of events.filter((entry) => entry.name === 'Animation')) {
    const data = event.args?.data ?? {}
    const id = String(data['id'])
    if (typeof data['displayName'] === 'string') names.set(id, data['displayName'])
    if (data['state'] === 'running') running.add(id)
    if (data['compositeFailed'] !== undefined) failed.set(id, { reason: data['compositeFailed'], unsupported: data['unsupportedProperties'] })
  }
  const summary = new Map<string, { total: number; failed: number }>()
  for (const id of running) {
    const name = names.get(id) ?? 'unnamed'
    const entry = summary.get(name) ?? { total: 0, failed: 0 }
    entry.total += 1
    if (failed.has(id)) entry.failed += 1
    summary.set(name, entry)
  }
  const uncomposited = [...failed].filter(([id]) => !ignored.includes(names.get(id) ?? ''))
  for (const [name, entry] of [...summary].sort()) console.log(`${name}: ${String(entry.total)} running, ${String(entry.failed)} on the main thread`)
  for (const [id, why] of uncomposited) console.log(`NOT COMPOSITED ${names.get(id) ?? id}: ${JSON.stringify(why)}`)
  console.log(uncomposited.length === 0 ? `all ${String(running.size)} running animations are composited` : `${String(uncomposited.length)} animations are not composited`)
  process.exitCode = uncomposited.length === 0 ? 0 : 1
} finally {
  browser.stop()
  rmSync(join(runDir, 'chrome-composite.pid'), { force: true })
}
