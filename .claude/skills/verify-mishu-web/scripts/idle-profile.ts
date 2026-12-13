import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome } from './cdp.ts'
import { PAGE_SCRIPT } from './long-session-perf-page.ts'

const [runDir, outFile, rateArg, id] = process.argv.slice(2)
if (runDir === undefined || outFile === undefined || rateArg === undefined || id === undefined) {
  console.error('usage: idle-profile.ts <built-run-dir> <out.json> <cpu-throttle-rate> <session-id>   (CPU profile of 5 s of idle work in a session, the self time of the top frames)')
  process.exit(2)
}
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }
const browser = await launchChrome({ pidFile: join(runDir, 'chrome-idle.pid') })
const { page } = browser

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number }
interface Profile { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }

try {
  await page.send('Emulation.setCPUThrottlingRate', { rate: Number(rateArg) })
  await page.goto('about:blank')
  await page.goto(`http://127.0.0.1:${String(port)}/#/sessions/${id}`)
  await page.waitFor('(document.querySelector(\'[data-testid="transcript"]\')?.getElementsByTagName(\'*\').length ?? 0) > 20', 120_000)
  await page.eval(PAGE_SCRIPT)
  await page.eval('window.__lsp.settle(2500, 120000)')
  await page.send('Profiler.enable')
  await page.send('Profiler.setSamplingInterval', { interval: 200 })
  await page.send('Profiler.start')
  await page.eval('window.__lsp.sleep(5000)')
  const { profile } = (await page.send('Profiler.stop')) as { profile: Profile }
  const byNode = new Map(profile.nodes.map((node) => [node.id, node]))
  const selfMs = new Map<string, number>()
  profile.samples.forEach((sample, index) => {
    const frame = byNode.get(sample)?.callFrame
    if (frame === undefined) return
    const key = `${frame.functionName === '' ? '(anonymous)' : frame.functionName} ${frame.url.split('/').slice(-1)[0] ?? ''}:${String(frame.lineNumber)}`
    selfMs.set(key, (selfMs.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000)
  })
  const top = [...selfMs].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([name, ms]) => [name, Math.round(ms * 10) / 10])
  writeFileSync(outFile, JSON.stringify({ id, rate: Number(rateArg), top }, null, 2))
  console.log(JSON.stringify(top.slice(0, 15)))
} finally {
  browser.stop()
  rmSync(join(runDir, 'chrome-idle.pid'), { force: true })
}
