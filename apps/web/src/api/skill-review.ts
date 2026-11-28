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
  sourceSyncHours: z.number().int(),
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
  ownerFrom: z.enum(['mishu', 'user-registry', 'source']),
  source: z.string().nullable(),
})
export type SkillRow = z.infer<typeof SkillRow>

export const SourceStatus = z.enum(['current', 'behind', 'ahead', 'diverged', 'dirty', 'detached', 'missing', 'unreadable'])
export type SourceStatus = z.infer<typeof SourceStatus>

export const Requirement = z.object({ tool: z.string(), found: z.boolean(), path: z.string().nullable(), needs: z.array(z.string()) })
export type Requirement = z.infer<typeof Requirement>

export const SourceSkill = z.object({ name: z.string(), linked: z.boolean(), conflict: z.string().nullable() })
export type SourceSkill = z.infer<typeof SourceSkill>

export const SourceRow = z.object({
  name: z.string(),
  url: z.string(),
  branch: z.string().nullable(),
  subfolder: z.string(),
  checkedOut: z.string().nullable(),
  commit: z.string().nullable(),
  status: SourceStatus,
  ahead: z.number().int(),
  behind: z.number().int(),
  lastFetchAt: z.string().nullable(),
  error: z.string().nullable(),
  syncing: z.boolean(),
  skills: z.array(SourceSkill),
  skipped: z.array(z.object({ folder: z.string(), why: z.string() })),
  requirements: z.array(Requirement),
})
export type SourceRow = z.infer<typeof SourceRow>

export interface AddSourceRequest {
  readonly url: string
  readonly branch?: string
  readonly subfolder?: string
  readonly name?: string
}

export const SkillSnapshot = z.object({
  skill: z.string(),
  id: z.string(),
  at: z.string(),
  session: z.string().nullable(),
  reason: z.enum(['review', 'before-restore']),
  files: z.number().int(),
})
export type SkillSnapshot = z.infer<typeof SkillSnapshot>

export const AgentSkillFolders = z.object({ agent: z.string(), label: z.string(), reads: z.array(z.string()) })
export type AgentSkillFolders = z.infer<typeof AgentSkillFolders>

export const SkillReviewFrame = z.object({ settings: ReviewSettings, agentFolders: z.array(AgentSkillFolders), log: z.array(ReviewLogEntry), skills: z.array(SkillRow), sources: z.array(SourceRow), snapshots: z.array(SkillSnapshot) }).nullable()
export type SkillReviewFrame = z.infer<typeof SkillReviewFrame>

const SettingsResponse = z.object({ settings: ReviewSettings })
const SkillResponse = z.object({ skill: SkillRow })
const SourceResponse = z.object({ source: SourceRow })
const SourcesResponse = z.object({ sources: z.array(SourceRow) })
const RestoreResponse = z.object({ restored: SkillSnapshot, backup: SkillSnapshot })

export interface SkillReviewApi {
  watch(handlers: TopicHandlers<SkillReviewFrame>): () => void
  updateSettings(patch: ReviewSettingsPatch): Promise<ReviewSettings>
  setAutoUpdate(name: string, autoUpdate: boolean): Promise<SkillRow>
  adopt(path: string, name?: string): Promise<SkillRow>
  release(name: string): Promise<void>
  addSource(request: AddSourceRequest): Promise<SourceRow>
  syncSource(name: string): Promise<SourceRow>
  syncSources(): Promise<SourceRow[]>
  resetSource(name: string): Promise<SourceRow>
  removeSource(name: string): Promise<void>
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
    addSource: async (request) => SourceResponse.parse(await send(`${BASE}/sources`, 'POST', request)).source,
    syncSource: async (name) => SourceResponse.parse(await send(`${BASE}/sources/${encodeURIComponent(name)}/sync`, 'POST')).source,
    syncSources: async () => SourcesResponse.parse(await send(`${BASE}/sources/sync`, 'POST')).sources,
    resetSource: async (name) => SourceResponse.parse(await send(`${BASE}/sources/${encodeURIComponent(name)}/reset`, 'POST', { confirm: true })).source,
    removeSource: async (name) => {
      await send(`${BASE}/sources/${encodeURIComponent(name)}`, 'DELETE')
    },
    restore: async (skill, id) => RestoreResponse.parse(await send(`${BASE}/snapshots/restore`, 'POST', { skill, id })),
  }
}
