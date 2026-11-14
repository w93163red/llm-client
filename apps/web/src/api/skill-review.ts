import { z } from 'zod'
import type { AppEvents, TopicHandlers } from './app-events.ts'
import type { Transport } from './transport.ts'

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
  userRegistry: z.string().nullable(),
  writingSkill: z.string().nullable(),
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
  adoptedFrom: z.string().nullable(),
  ownerFrom: z.enum(['mishu', 'user-registry']),
})
export type SkillRow = z.infer<typeof SkillRow>

export const SkillSnapshot = z.object({
  skill: z.string(),
  id: z.string(),
  at: z.string(),
  session: z.string().nullable(),
  reason: z.enum(['review', 'before-restore']),
  files: z.number().int(),
})
export type SkillSnapshot = z.infer<typeof SkillSnapshot>

export const SkillReviewFrame = z.object({ settings: ReviewSettings, log: z.array(ReviewLogEntry), skills: z.array(SkillRow), snapshots: z.array(SkillSnapshot) }).nullable()
export type SkillReviewFrame = z.infer<typeof SkillReviewFrame>

const SettingsResponse = z.object({ settings: ReviewSettings })
const SkillResponse = z.object({ skill: SkillRow })
const RestoreResponse = z.object({ restored: SkillSnapshot, backup: SkillSnapshot })

export interface SkillReviewApi {
  watch(handlers: TopicHandlers<SkillReviewFrame>): () => void
  updateSettings(patch: ReviewSettingsPatch): Promise<ReviewSettings>
  setAutoUpdate(name: string, autoUpdate: boolean): Promise<SkillRow>
  adopt(path: string, name?: string): Promise<SkillRow>
  release(name: string): Promise<void>
  restore(skill: string, id: string): Promise<{ restored: SkillSnapshot; backup: SkillSnapshot }>
}

const BASE = '/api/skill-review'

export function createHttpSkillReviewApi(send: Transport, events: AppEvents): SkillReviewApi {
  return {
    watch: (handlers) => events.watch('skill-review', SkillReviewFrame, handlers),
    updateSettings: async (patch) => SettingsResponse.parse(await send(`${BASE}/settings`, 'POST', patch)).settings,
    setAutoUpdate: async (name, autoUpdate) =>
      SkillResponse.parse(await send(`${BASE}/skills/${encodeURIComponent(name)}`, 'POST', { autoUpdate })).skill,
    adopt: async (path, name) => SkillResponse.parse(await send(`${BASE}/adopt`, 'POST', name === undefined ? { path } : { path, name })).skill,
    release: async (name) => {
      await send(`${BASE}/adopted/${encodeURIComponent(name)}`, 'DELETE')
    },
    restore: async (skill, id) => RestoreResponse.parse(await send(`${BASE}/snapshots/restore`, 'POST', { skill, id })),
  }
}
