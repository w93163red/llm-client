import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from './cdp.ts'

export interface RunInfo {
  repo: string
  mode: 'mock' | 'real' | 'built'
  workspace: string
  data: string
  plan: string
  scratch: string
  realAgents: boolean
  fakeCommands?: boolean
}

export interface ScenarioContext {
  page: Page
  base: string
  run: RunInfo
  shot: (label: string) => Promise<void>
  check: (label: string, ok: boolean, detail?: unknown) => void
}

export type Scenario = (context: ScenarioContext) => Promise<void>

export class StepFailed extends Error {}

const STEP_WAIT_MS = 4000

export async function gate({ page, check }: Pick<ScenarioContext, 'page' | 'check'>, label: string, expression: string, timeoutMs = STEP_WAIT_MS): Promise<void> {
  const ok = await page.waitFor(expression, timeoutMs).then(() => true, () => false)
  check(label, ok, ok ? undefined : expression)
  if (!ok) throw new StepFailed(label)
}

export const READY = '[data-testid="attachment"][data-state="ready"]'
export const MESSAGE = 'textarea[aria-label="Message"]'
export const READY_COUNT = (n: number) => `document.querySelectorAll(${JSON.stringify(READY)}).length === ${String(n)}`

export const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function openPreview(page: Page, format: 'pdf' | 'latex' | 'markdown'): Promise<void> {
  const tab = '[data-testid="panel-tab-preview"]'
  const picker = '[data-testid="preview-format"]'
  await page.click(tab)
  await page.waitForSelector(picker)
  await page.eval(`(() => {
    const select = document.querySelector(${JSON.stringify(picker)})
    select.value = ${JSON.stringify(format)}
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
}

export const mockUrl = (base: string, query = '', hash = '') => `${base}?mock=1${query}${hash}`

export const readRunInfo = (runDir: string): RunInfo => JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as RunInfo

export interface NewSessionForm {
  page: Page
  message: string
  folder?: string
  agent?: string
  strict?: boolean
}

const SETTINGS_POPOVERS = '[data-testid="config-popover"], [data-testid="session-popover"]'

export async function closeSettings(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3 && (await page.count(SETTINGS_POPOVERS)) > 0; attempt++) {
    await page.pressChord('Escape', 'Escape', 27, 0)
  }
  await page.waitFor(`document.querySelector('${SETTINGS_POPOVERS}') === null`)
}

async function openSettings(page: Page, trigger: string, popover: string): Promise<void> {
  if ((await page.count(`${popover}:not([data-closed])`)) > 0) return
  await page.click(`[data-testid="${trigger}"]`)
  await page.waitForSelector(popover)
}

export const openNewSessionSettings = (page: Page) => openSettings(page, 'session-settings', '[data-testid="session-popover"]')

export const openConfigSettings = (page: Page) => openSettings(page, 'config-settings', '[data-testid="config-popover"]')

export const FOLDER_POPOVER = '[data-testid="folder-popover"]'
export const FOLDER_INPUT = '[data-testid="folder-path-input"]'
export const FOLDER_TRIGGER = '[data-testid="folder-trigger"]'
export const folderIs = (path: string) => `document.querySelector(${JSON.stringify(FOLDER_TRIGGER)}).getAttribute("aria-label") === ${JSON.stringify(`Folder: ${path}`)}`

export const openFolderMenu = (page: Page) => openSettings(page, 'folder-trigger', FOLDER_POPOVER)

export async function closeFolderMenu(page: Page): Promise<void> {
  if ((await page.count(FOLDER_POPOVER)) > 0) await page.pressChord('Escape', 'Escape', 27, 0)
  await page.waitFor(`document.querySelector('${FOLDER_POPOVER}') === null`)
}

export async function setFolder(page: Page, folder: string): Promise<void> {
  await openFolderMenu(page)
  await page.replaceText(FOLDER_INPUT, folder)
  await closeFolderMenu(page)
}

export async function browseFolder(page: Page): Promise<void> {
  await openFolderMenu(page)
  await page.click('[data-testid="folder-browse"]')
}

export async function chooseConfig(page: Page, id: string, value: string): Promise<void> {
  await openConfigSettings(page)
  if ((await page.count(`[data-testid="config-menu-${id}"]`)) === 0) await page.click(`[data-testid="config-row-${id}"]`)
  await page.click(`[data-testid="config-value-${value}"]`)
}

export async function pickAgentInSettings(page: Page, agent: string): Promise<void> {
  await openNewSessionSettings(page)
  if ((await page.count('[data-testid="agent-option-' + agent + '"]')) === 0) await page.click('[data-testid="agent-picker"]')
  await page.click(`[data-testid="agent-option-${agent}"]`)
}

export async function configValues(page: Page, ids: readonly string[]): Promise<(string | null)[]> {
  await openConfigSettings(page)
  if ((await page.count('[data-testid="settings-back"]')) > 0) await page.click('[data-testid="settings-back"]')
  return page.eval<(string | null)[]>(`${JSON.stringify(ids)}.map((id) => {
    const row = document.querySelector('[data-testid="config-row-' + id + '"]')
    if (row === null) return null
    return row.getAttribute('role') === 'switch' ? (row.getAttribute('aria-checked') === 'true' ? 'On' : 'Off') : row.querySelector('[data-testid="config-current-' + id + '"]').textContent.trim()
  })`)
}

export async function pickWelcomeAgent(page: Page, { agent, folder }: { agent?: string | undefined; folder?: string | undefined }): Promise<void> {
  await page.waitForSelector('[data-testid="new-session"]')
  await page.waitFor('document.querySelector("[data-testid=session-settings]").textContent.trim() !== "No agent available"')
  if (agent !== undefined) {
    await pickAgentInSettings(page, agent)
    await closeSettings(page)
  }
  if (folder !== undefined) await setFolder(page, folder)
}

export const SESSION_ID = 'decodeURIComponent(location.hash.slice("#/sessions/".length))'

export const sessionIdOf = (page: Page): Promise<string> => page.eval<string>(SESSION_ID)

export async function startSessionFromWelcome({ page, message, folder, agent, strict }: NewSessionForm): Promise<void> {
  await pickWelcomeAgent(page, { agent, folder })
  if (strict === true) {
    await openNewSessionSettings(page)
    await page.click('[data-testid="strict-toggle"]')
    await closeSettings(page)
  }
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
  return { id: await sessionIdOf(page), title: message }
}

export function awaitIdle(page: Page, timeoutMs?: number): Promise<void> {
  return page.waitFor('document.querySelector("[data-testid=working-row]") === null && document.querySelector("[data-testid=stop-button]") === null', timeoutMs)
}

export async function sendInComposer(page: Page, text: string): Promise<void> {
  const bubbles = 'document.querySelectorAll("[data-testid=user-bubble]").length'
  const before = await page.eval<number>(bubbles)
  await page.replaceText('textarea[aria-label="Message"]', text)
  await page.click('[data-testid="send-button"]')
  await page.waitFor(`${bubbles} > ${String(before)}`, 5000)
}

export interface LogEvent {
  readonly kind: string
  readonly status?: { readonly state: string; readonly stopReason?: string }
  readonly ok?: boolean
  readonly text?: string
  readonly message?: string
}

export const eventLogOf = (page: Page, id: string): Promise<LogEvent[]> =>
  page.eval<LogEvent[]>(`(async () => {
    const controller = new AbortController()
    const response = await fetch('/api/sessions/' + encodeURIComponent(${JSON.stringify(id)}) + '/events', { signal: controller.signal })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (!buffer.includes('event: synced')) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
    }
    controller.abort()
    return buffer.split('\\n\\n').flatMap((frame) => {
      const line = frame.split('\\n').find((l) => l.startsWith('data: '))
      return line === undefined || frame.startsWith('event:') ? [] : [JSON.parse(line.slice(6))]
    })
  })()`)

const ALT = 1

export async function pressQueueKey(page: Page): Promise<void> {
  await page.pressChord('Enter', 'Enter', 13, ALT)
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
