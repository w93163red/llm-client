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

export async function sendFromComposer(page: Page, text: string): Promise<void> {
  await page.type('textarea[aria-label="Message"]', text)
  await page.waitFor('!document.querySelector("[data-testid=send-button]").disabled')
  await page.click('[data-testid="send-button"]')
}
