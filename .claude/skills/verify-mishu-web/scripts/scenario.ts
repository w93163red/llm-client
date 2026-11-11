import type { Page } from './cdp.ts'

export interface ScenarioContext {
  page: Page
  base: string
  shot: (label: string) => Promise<void>
  check: (label: string, ok: boolean, detail?: unknown) => void
}

export type Scenario = (context: ScenarioContext) => Promise<void>

export const mockUrl = (base: string, query = '', hash = '') => `${base}?mock=1${query}${hash}`
