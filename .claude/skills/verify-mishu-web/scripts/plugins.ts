import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { VerifyServer } from '../../../../scripts/verify/server.ts'
import { ShellStandIn } from './shell-standin.ts'
import type { Page } from './cdp.ts'
import type { RunInfo } from './scenario.ts'

export const fixtureDir = (run: RunInfo, name: string): string => join(run.repo, 'packages/plugin-host/test/fixtures/plugins', name)

export const rowSelector = (name: string) => `[data-testid="plugin-row"][data-plugin="${name}"]`
export const switchOf = (name: string) => `${rowSelector(name)} [role="switch"]`

export const SAFE_MODE_BANNER = '[data-testid="safe-mode-banner"]'
export const CRASH_LOOP_OFFER = '[data-testid="crash-loop-banner"]'

export const shown = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`
export const stateIs = (name: string, state: string): string =>
  `document.querySelector(${JSON.stringify(rowSelector(name))})?.dataset.state === ${JSON.stringify(state)}`

export const gone = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) === null`

export async function openPlugins(page: Page): Promise<void> {
  await page.click('[data-testid="rail-plugins"]')
  await page.waitForSelector('[data-testid="plugins-page"]')
  await page.waitFor('document.querySelectorAll("[data-testid=plugin-row]").length > 0')
}

export async function openPluginsAt(page: Page, url: string): Promise<void> {
  await page.goto(url)
  await page.waitForSelector('[data-testid="rail-plugins"]')
  await openPlugins(page)
}

export const stateOf = (page: Page, name: string): Promise<string | null> =>
  page.eval<string | null>(`document.querySelector(${JSON.stringify(rowSelector(name))})?.dataset.state ?? null`)

export const waitForState = (page: Page, name: string, state: string): Promise<void> =>
  page.waitFor(stateIs(name, state), 15000)

export const waitForRow = (page: Page, name: string): Promise<void> => page.waitForSelector(rowSelector(name), 15000)

export const waitForNoRow = (page: Page, name: string): Promise<void> => page.waitFor(`document.querySelector(${JSON.stringify(rowSelector(name))}) === null`, 15000)

export async function addFolder(page: Page, path: string): Promise<void> {
  if ((await page.count('[data-testid="add-plugin"]')) === 0) await page.click('[data-testid="add-plugin-toggle"]')
  await page.waitForSelector('[data-testid="add-plugin"]')
  await page.replaceText('input[aria-label="Plugin folder path"]', path)
  await page.waitFor('!document.querySelector("[data-testid=add-plugin] button[type=submit]").disabled')
  await page.click('[data-testid="add-plugin"] button[type="submit"]')
  await waitForRow(page, path.split('/').at(-1) ?? '')
}

export const apiStatus = (page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> =>
  page.eval(`(async () => {
    const r = await fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, ${body === undefined ? '' : `headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))}`} })
    const text = await r.text()
    return { status: r.status, body: text === '' ? null : JSON.parse(text) }
  })()`)

interface OwnServer {
  readonly env?: Record<string, string>
  readonly args?: readonly string[]
  readonly seed?: (dataDir: string) => void
  readonly readyPath?: string
  readonly webDir?: string
}

export async function withOwnServer(run: RunInfo, name: string, options: OwnServer, body: (server: VerifyServer) => Promise<void>): Promise<void> {
  if (run.mode === 'mock') throw new Error(`${name} needs a real-server run: launch with MISHU_VERIFY_MODE=real or built`)
  const webDir = options.webDir ?? join(run.repo, 'apps/web/dist')
  if (!existsSync(join(webDir, 'index.html'))) throw new Error(`build the web app first: bun run --cwd apps/web build (${webDir} has no index.html)`)
  const data = join(run.workspace, '..', `${name}-data`)
  rmSync(data, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  options.seed?.(data)
  const server = new VerifyServer({
    repo: run.repo,
    dataDir: data,
    log: join(data, '..', `${name}-server.log`),
    env: { MISHU_WEB_DIR: webDir, ...options.env },
    ...(options.args === undefined ? {} : { args: options.args }),
    ...(options.readyPath === undefined ? {} : { readyPath: options.readyPath }),
  })
  try {
    await server.start()
    await body(server)
  } finally {
    await server.stop()
  }
}

export const entryCount = (page: Page, suffix: string): Promise<number> =>
  page.eval<number>(`performance.getEntriesByType('resource').filter((entry) => new URL(entry.name).pathname === ${JSON.stringify(suffix)}).length`)

export const holds = (page: Page, expression: string, timeoutMs = 8000): Promise<boolean> => page.waitFor(expression, timeoutMs).then(() => true, () => false)

export const becomes = (page: Page, name: string, state: string, timeoutMs = 8000): Promise<boolean> =>
  holds(page, stateIs(name, state), timeoutMs)

export async function withShellStandIn(run: RunInfo, name: string, holdMs: number, body: (front: ShellStandIn, data: string) => Promise<void>, env?: Readonly<Record<string, string>>): Promise<void> {
  if (run.mode === 'mock') throw new Error(`${name} needs a real-server run: launch with MISHU_VERIFY_MODE=real or built`)
  const webDir = join(run.repo, 'apps/web/dist')
  if (!existsSync(join(webDir, 'index.html'))) throw new Error(`build the web app first: bun run --cwd apps/web build (${webDir} has no index.html)`)
  const data = join(run.workspace, '..', `${name}-data`)
  rmSync(data, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  const front = new ShellStandIn({ repo: run.repo, dataDir: data, webDir, logDir: join(data, '..'), holdMs, ...(env === undefined ? {} : { env }) })
  try {
    await front.start()
    await body(front, data)
  } finally {
    await front.stop()
  }
}
