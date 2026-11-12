import { z } from 'zod'

export const RunStyle = z.enum(['inline', 'fork'])
export type RunStyle = z.infer<typeof RunStyle>

export const ReviewSettings = z.object({
  enabled: z.boolean(),
  threshold: z.number().int(),
  style: RunStyle,
  waitUntilIdle: z.boolean(),
  reviewModel: z.string().nullable(),
  includeSubagents: z.boolean(),
  skipNonInteractive: z.boolean(),
  bodyLimit: z.number().int(),
  refsLimit: z.number().int(),
  library: z.string(),
  publishTo: z.array(z.string()),
  prompt: z.string(),
})
export type ReviewSettings = z.infer<typeof ReviewSettings>
export type ReviewSettingsPatch = Partial<ReviewSettings>

export const OutcomeKind = z.enum(['saved', 'patched', 'proposed', 'blocked', 'nothing', 'cancelled', 'failed'])
export type OutcomeKind = z.infer<typeof OutcomeKind>

export const ReviewLogEntry = z.object({
  id: z.string(),
  at: z.string(),
  session: z.string(),
  agent: z.string(),
  title: z.string(),
  toolCalls: z.number().int(),
  style: z.enum(['inline', 'fork', 'fresh']),
  outcome: z.object({ kind: OutcomeKind, skills: z.array(z.string()) }),
  line: z.string(),
  reply: z.string(),
})
export type ReviewLogEntry = z.infer<typeof ReviewLogEntry>

export const SkillRow = z.object({
  name: z.string(),
  owner: z.enum(['agent', 'user']),
  autoUpdate: z.boolean(),
  lastChange: z.object({ at: z.string(), summary: z.string(), session: z.string().optional() }).nullable(),
  blockedIn: z.array(z.string()),
  unreadableIn: z.array(z.string()),
})
export type SkillRow = z.infer<typeof SkillRow>

const SettingsResponse = z.object({ settings: ReviewSettings })
const LogResponse = z.object({ entries: z.array(ReviewLogEntry) })
const SkillsResponse = z.object({ skills: z.array(SkillRow) })
const SkillResponse = z.object({ skill: SkillRow })

export interface SkillReviewApi {
  settings(): Promise<ReviewSettings>
  updateSettings(patch: ReviewSettingsPatch): Promise<ReviewSettings>
  log(session?: string): Promise<ReviewLogEntry[]>
  skills(): Promise<SkillRow[]>
  setAutoUpdate(name: string, autoUpdate: boolean): Promise<SkillRow>
}

export type Transport = (path: string, method: 'GET' | 'POST', body?: unknown) => Promise<unknown>

const BASE = '/api/skill-review'

export function createHttpSkillReviewApi(send: Transport): SkillReviewApi {
  return {
    settings: async () => SettingsResponse.parse(await send(`${BASE}/settings`, 'GET')).settings,
    updateSettings: async (patch) => SettingsResponse.parse(await send(`${BASE}/settings`, 'POST', patch)).settings,
    log: async (session) =>
      LogResponse.parse(await send(session === undefined ? `${BASE}/log` : `${BASE}/log?session=${encodeURIComponent(session)}`, 'GET')).entries,
    skills: async () => SkillsResponse.parse(await send(`${BASE}/skills`, 'GET')).skills,
    setAutoUpdate: async (name, autoUpdate) =>
      SkillResponse.parse(await send(`${BASE}/skills/${encodeURIComponent(name)}`, 'POST', { autoUpdate })).skill,
  }
}
