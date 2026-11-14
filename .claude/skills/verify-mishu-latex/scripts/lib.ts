import { LatexState } from '@mishu/protocol'
import type { Page } from '../../verify-mishu-web/scripts/cdp.ts'
import { sleep } from '../../verify-mishu-web/scripts/scenario.ts'
import type { RunInfo } from '../../verify-mishu-web/scripts/scenario.ts'
import type { PaperFacts } from './paper.ts'

export const PANEL = '[data-testid="side-panel"]'
export const tab = (id: string): string => `[data-testid="panel-tab-${id}"]`
export const STATUS = '[data-testid="latex-status"]'
export const PDF_CANVAS = '[data-testid="pdf-panel"] .page canvas'
export const VIEWPORT = '[data-testid="pdf-viewport"]'

export interface LatexRunInfo extends RunInfo {
  readonly tex: 'present' | 'hidden'
  readonly paper: PaperFacts
}

export const latexRun = (info: RunInfo): LatexRunInfo => info as LatexRunInfo

export async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

export async function latexState(base: string, sessionId: string): Promise<LatexState> {
  return LatexState.parse(await (await fetch(`${base}api/sessions/${encodeURIComponent(sessionId)}/latex`)).json())
}

export async function openTab(page: Page, id: string): Promise<void> {
  await page.click(tab(id))
  await page.waitFor(`document.querySelector(${JSON.stringify(tab(id))})?.getAttribute("aria-selected") === "true"`)
}

export const pdfText = (page: Page): Promise<string> => page.eval<string>(`[...document.querySelectorAll('.textLayer span')].map((span) => span.textContent).join(' ')`)

export async function buildOnce(base: string, sessionId: string, timeoutMs = 120_000): Promise<LatexState> {
  const started = await fetch(`${base}api/sessions/${encodeURIComponent(sessionId)}/latex/build`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  if (started.status !== 202) throw new Error(`the build request answered ${String(started.status)}`)
  let state = await latexState(base, sessionId)
  await until(async () => {
    state = await latexState(base, sessionId)
    return state.build.state !== 'building' && state.build.state !== 'idle'
  }, 'the build to finish', timeoutMs)
  return state
}

export const MESSAGE = 'textarea[aria-label="Message"]'
