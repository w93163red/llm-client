import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '../../../verify-mishu-web/scripts/cdp.ts'
import { launchChrome } from '../../../verify-mishu-web/scripts/cdp.ts'

export type Check = (label: string, ok: boolean, detail?: unknown) => void

export async function driveBrowser(outDir: string, name: string, body: (page: Page, check: Check) => Promise<void>): Promise<never> {
  mkdirSync(outDir, { recursive: true })
  const pidFile = join(outDir, 'chrome.pid')
  const browser = await launchChrome({ pidFile })
  const { page } = browser
  let failures = 0
  const check: Check = (label, ok, detail) => {
    if (!ok) failures += 1
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
  }
  try {
    await body(page, check)
  } catch (error) {
    check(`the ${name} drive ran to the end: ${error instanceof Error ? error.message : String(error)}`, false)
    await page.screenshot(join(outDir, 'failure.png'))
  } finally {
    browser.stop()
    rmSync(pidFile, { force: true })
  }
  process.exit(failures === 0 ? 0 : 1)
}
