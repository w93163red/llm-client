import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchChrome } from '../../verify-mishu-web/scripts/cdp.ts'
import type { ChromeOptions } from '../../verify-mishu-web/scripts/cdp.ts'
import { readRunInfo, StepFailed } from '../../verify-mishu-web/scripts/scenario.ts'
import type { RunInfo, Scenario } from '../../verify-mishu-web/scripts/scenario.ts'

const [runDir, ...names] = process.argv.slice(2)
if (runDir === undefined || names.length === 0) {
  console.error('usage: drive.ts <run-dir> <scenario>...')
  process.exit(2)
}

const { port } = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as { port: number }
const here = dirname(fileURLToPath(import.meta.url))
const base = `http://127.0.0.1:${String(port)}/`
const run = readRunInfo(runDir)
const results: { scenario: string; checks: { label: string; ok: boolean; detail: unknown }[]; skipped?: string }[] = []
const browser = await launchChrome({ pidFile: join(runDir, 'chrome.pid') })

try {
  for (const name of names) {
    const dir = join(runDir, name)
    mkdirSync(dir, { recursive: true })
    const { run: scenario, chrome, skip } = (await import(join(here, 'scenarios', `${name}.ts`))) as { run: Scenario; chrome?: ChromeOptions; skip?: (info: RunInfo) => string | undefined }
    const skipped = skip?.(run)
    if (skipped !== undefined) {
      console.log(`SKIP  ${name}: ${skipped}`)
      results.push({ scenario: name, checks: [], skipped })
      continue
    }
    const checks: { label: string; ok: boolean; detail: unknown }[] = []
    const check = (label: string, ok: boolean, detail?: unknown) => {
      checks.push({ label, ok, detail })
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
    }
    const own = chrome && (await launchChrome({ ...chrome, pidFile: join(runDir, `chrome-${name}.pid`) }))
    const { page } = own ?? browser
    try {
      await scenario({ page, base, run, shot: (label) => page.screenshot(join(dir, `${label}.png`)), check })
    } catch (error) {
      if (!(error instanceof StepFailed)) check(`scenario ran to the end: ${error instanceof Error ? error.message : String(error)}`, false)
      await page.screenshot(join(dir, 'failure.png'))
    } finally {
      own?.stop()
      rmSync(join(runDir, `chrome-${name}.pid`), { force: true })
    }
    results.push({ scenario: name, checks })
  }
} finally {
  browser.stop()
  rmSync(join(runDir, 'chrome.pid'), { force: true })
}

writeFileSync(join(runDir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((result) => result.checks.every((c) => c.ok)) ? 0 : 1)
