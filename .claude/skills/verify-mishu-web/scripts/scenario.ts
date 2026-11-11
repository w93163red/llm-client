import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from './cdp.ts'

export interface RunInfo {
  mode: 'mock' | 'real' | 'built'
  workspace: string
  data: string
  plan: string
}

export interface ScenarioContext {
  page: Page
  base: string
  run: RunInfo
  shot: (label: string) => Promise<void>
  check: (label: string, ok: boolean, detail?: unknown) => void
}

export type Scenario = (context: ScenarioContext) => Promise<void>

export const mockUrl = (base: string, query = '', hash = '') => `${base}?mock=1${query}${hash}`

export const readRunInfo = (runDir: string): RunInfo => JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as RunInfo

export interface NewSessionForm {
  page: Page
  message: string
  folder?: string
  agent?: string
  strict?: boolean
}

export async function startSessionFromWelcome({ page, message, folder, agent, strict }: NewSessionForm): Promise<void> {
  await page.waitForSelector('[data-testid="new-session"]')
  await page.waitFor('document.querySelector("[data-testid=agent-picker]").textContent.trim() !== "No agent available"')
  if (agent !== undefined) {
    await page.click('[data-testid="agent-picker"]')
    await page.click(`[data-testid="agent-option-${agent}"]`)
  }
  if (folder !== undefined) {
    await page.replaceText('input[aria-label="Folder"]', folder)
  }
  if (strict === true) await page.click('[data-testid="strict-toggle"]')
  await page.type('textarea[aria-label="Message"]', message)
  await page.waitFor('!document.querySelector("[data-testid=start-button]").disabled')
  await page.click('[data-testid="start-button"]')
  await page.waitFor('location.hash.startsWith("#/sessions/")', 15000)
  await page.waitForSelector('[data-testid="composer"], [data-testid="approval-card"]')
}

export interface RealSession {
  readonly id: string
  readonly title: string
}

export async function startFakeSession({ page, base, run, message }: { page: Page; base: string; run: RunInfo; message: string }): Promise<RealSession> {
  await page.goto(`${base}?theme=light#/new`)
  await startSessionFromWelcome({ page, message, folder: run.workspace, agent: 'fake' })
  await page.waitFor(`document.querySelector("[data-testid=assistant-text]")?.textContent === ${JSON.stringify(`echo: ${message}`)}`, 15000)
  await page.waitFor('document.querySelector("[data-testid=working-row]") === null')
  return { id: await page.eval<string>('decodeURIComponent(location.hash.slice("#/sessions/".length))'), title: message }
}

export async function sendInComposer(page: Page, text: string): Promise<void> {
  const bubbles = 'document.querySelectorAll("[data-testid=user-bubble]").length'
  const before = await page.eval<number>(bubbles)
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.replaceText('textarea[aria-label="Message"]', text)
    await page.eval(`(() => {
      const box = document.querySelector('textarea[aria-label="Message"]')
      if (box.value === ${JSON.stringify(text)}) return
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ${JSON.stringify(text)})
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await page.pressEnter()
    try {
      await page.waitFor(`${bubbles} > ${String(before)}`, 3000)
      return
    } catch (error) {
      if (attempt === 3) throw error
    }
  }
}

export const directive = (tool: string, args: Record<string, unknown>) => `call ${tool} ${JSON.stringify(args)}`

export async function inBothThemes({ page, shot }: Pick<ScenarioContext, 'page' | 'shot'>, label: string): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await page.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    await shot(`${label}-${theme}`)
  }
  await page.eval('document.documentElement.dataset.theme = "light"')
}

export interface ActiveChild {
  readonly id: string
  readonly text: string
  readonly group: string
}

export function activeChildrenOf(page: Page, parentTitle: string): Promise<ActiveChild[]> {
  return page.eval<ActiveChild[]>(`[...document.querySelectorAll('[data-testid="active-row"]')]
    .filter((row) => row.textContent.includes(${JSON.stringify(`from ${parentTitle}`)}))
    .map((row) => ({ id: row.dataset.sessionId, text: row.textContent, group: row.dataset.group }))`)
}

export const parentRow = (parentId: string) => `[data-testid="session-row"][data-session-id="${parentId}"]`

export async function sendFromComposer(page: Page, text: string): Promise<void> {
  await page.type('textarea[aria-label="Message"]', text)
  await page.waitFor('!document.querySelector("[data-testid=send-button]").disabled')
  await page.click('[data-testid="send-button"]')
}
