import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchChrome } from './cdp.ts'
import { round, summariseSwitch } from './long-session-perf-lib.ts'
import type { Switched } from './long-session-perf-lib.ts'
import { PAGE_SCRIPT } from './long-session-perf-page.ts'

const [runDir, outFile, rateArg, mbpsArg, ...ids] = process.argv.slice(2)
if (runDir === undefined || outFile === undefined || rateArg === undefined || mbpsArg === undefined || ids.length === 0) {
  console.error('usage: first-open-perf.ts <real-or-built-run-dir> <out.json> <cpu-throttle-rate> <network-mbps, 0 for none> <session-id>...   (the network run adds 5 ms latency; VIEWPORT=<w>x<h> sets the window; SHOT_DIR=<dir> saves one screenshot per session after the open, named <id>-<w>x<h>.png)')
  process.exit(2)
}
const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }
const base = `http://127.0.0.1:${String(port)}/`
const browser = await launchChrome({ pidFile: join(runDir, 'chrome-first-open.pid') })
const { page } = browser
const WINDOW_MS = 8000
const mbps = Number(mbpsArg)
const [width = 1440, height = 900] = (process.env['VIEWPORT'] ?? '1440x900').split('x').map(Number)

let received = 0
page.onEvent('Network.dataReceived', (params) => {
  received += (params as { encodedDataLength: number }).encodedDataLength
})

const out: Record<string, unknown> = { rate: Number(rateArg), mbps, sessions: {} }
try {
  await page.send('Network.enable')
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await page.send('Emulation.setCPUThrottlingRate', { rate: Number(rateArg) })
  for (const id of ids) {
    await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await page.goto('about:blank')
    await page.goto(`${base}#/new`)
    await page.waitForSelector(`[data-testid="session-row"][data-session-id="${id}"] button`, 30_000)
    await page.eval(PAGE_SCRIPT)
    await page.eval('window.__lsp.sleep(800)')
    if (mbps > 0) await page.send('Network.emulateNetworkConditions', { offline: false, latency: 5, downloadThroughput: (mbps * 1_000_000) / 8, uploadThroughput: (mbps * 1_000_000) / 8 })
    received = 0
    const switched = await page.eval<Switched>(`window.__lsp.switchTo(${JSON.stringify(id)}, ${String(WINDOW_MS)})`)
    const tail = await page.eval<string>(`(document.querySelector('[data-testid="transcript"]')?.innerText ?? '').trim().slice(-120)`)
    const entry = { ...summariseSwitch(switched, id), transferredMB: round(received / 1048576), transcriptTail: tail }
    if (process.env['SHOT_DIR'] !== undefined) {
      mkdirSync(process.env['SHOT_DIR'], { recursive: true })
      for (const label of width < 700 ? ['Hide sidebar', 'Close side panel'] : []) {
        if ((await page.count(`button[aria-label="${label}"]`)) > 0) await page.click(`button[aria-label="${label}"]`)
      }
      await page.eval('window.__lsp.sleep(500)')
      await page.screenshot(join(process.env['SHOT_DIR'], `${id.slice(0, 8)}-${String(width)}x${String(height)}.png`))
    }
    ;(out['sessions'] as Record<string, unknown>)[id] = entry
    console.log(id, JSON.stringify(entry))
  }
} finally {
  browser.stop()
  rmSync(join(runDir, 'chrome-first-open.pid'), { force: true })
}
mkdirSync(join(outFile, '..'), { recursive: true })
writeFileSync(outFile, JSON.stringify(out, null, 2))
