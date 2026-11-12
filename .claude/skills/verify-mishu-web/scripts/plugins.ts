import { join } from 'node:path'
import type { Page } from './cdp.ts'
import type { RunInfo } from './scenario.ts'

export const fixtureDir = (run: RunInfo, name: string): string => join(run.repo, 'packages/plugin-host/test/fixtures/plugins', name)

export const rowSelector = (name: string) => `[data-testid="plugin-row"][data-plugin="${name}"]`
export const switchOf = (name: string) => `${rowSelector(name)} [role="switch"]`

export async function openPlugins(page: Page): Promise<void> {
  await page.click('[data-testid="rail-plugins"]')
  await page.waitForSelector('[data-testid="plugins-page"]')
  await page.waitFor('document.querySelectorAll("[data-testid=plugin-row]").length > 0')
}

export const stateOf = (page: Page, name: string): Promise<string | null> =>
  page.eval<string | null>(`document.querySelector(${JSON.stringify(rowSelector(name))})?.dataset.state ?? null`)

export const waitForState = (page: Page, name: string, state: string): Promise<void> =>
  page.waitFor(`document.querySelector(${JSON.stringify(rowSelector(name))})?.dataset.state === ${JSON.stringify(state)}`, 15000)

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
