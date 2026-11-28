import { z } from 'zod'
import type { Requirement } from './requirements.ts'
import type { AgentSkillFolders, ReviewSettings, ReviewSettingsPatch } from './settings.ts'

export class SkillReviewError extends Error {
  readonly code: 'bad-request' | 'not-found'

  constructor(code: SkillReviewError['code'], message: string) {
    super(message)
    this.name = 'SkillReviewError'
    this.code = code
  }
}

export const OutcomeKind = z.enum(['saved', 'patched', 'proposed', 'blocked', 'nothing', 'cancelled', 'failed'])
export type OutcomeKind = z.infer<typeof OutcomeKind>

export const ReviewLogEntry = z.object({
  id: z.string().min(1),
  at: z.iso.datetime(),
  session: z.string().min(1),
  agent: z.string().min(1),
  title: z.string(),
  toolCalls: z.number().int().nonnegative(),
  style: z.enum(['inline', 'fork', 'fresh']),
  outcome: z.object({ kind: OutcomeKind, skills: z.array(z.string()) }),
  line: z.string(),
  reply: z.string(),
  proposals: z.string().optional(),
})
export type ReviewLogEntry = z.infer<typeof ReviewLogEntry>

export const AutoUpdateRequest = z.object({ autoUpdate: z.boolean() })
export const AdoptRequest = z.object({ path: z.string().min(1), name: z.string().min(1).optional() })
export const RestoreRequest = z.object({ skill: z.string().min(1), id: z.string().min(1) })
export const AddSourceRequest = z.object({
  url: z.string().min(1),
  branch: z.string().min(1).optional(),
  subfolder: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
})
export type AddSourceRequest = z.infer<typeof AddSourceRequest>
export const ResetSourceRequest = z.object({ confirm: z.literal(true) })

export interface SkillSnapshot {
  readonly skill: string
  readonly id: string
  readonly at: string
  readonly session: string | null
  readonly reason: 'review' | 'before-restore'
  readonly files: number
}

export interface SkillRow {
  readonly name: string
  readonly owner: 'agent' | 'user'
  readonly autoUpdate: boolean
  readonly lastChange: { readonly at: string; readonly summary: string; readonly session?: string } | null
  readonly blockedIn: readonly string[]
  readonly unreadableIn: readonly string[]
  readonly adoptedFrom: string | null
  readonly ownerFrom: 'mishu' | 'user-registry' | 'source'
  readonly source: string | null
}

export type SourceStatus = 'current' | 'behind' | 'ahead' | 'diverged' | 'dirty' | 'detached' | 'missing' | 'unreadable'

export interface SourceSkill {
  readonly name: string
  readonly linked: boolean
  readonly conflict: string | null
}

export interface SourceRow {
  readonly name: string
  readonly url: string
  readonly branch: string | null
  readonly subfolder: string
  readonly checkedOut: string | null
  readonly commit: string | null
  readonly status: SourceStatus
  readonly ahead: number
  readonly behind: number
  readonly lastFetchAt: string | null
  readonly error: string | null
  readonly syncing: boolean
  readonly skills: readonly SourceSkill[]
  readonly skipped: readonly { readonly folder: string; readonly why: string }[]
  readonly requirements: readonly Requirement[]
}

export interface ReviewState {
  readonly running: string | null
  readonly queued: readonly { readonly session: string; readonly since: string }[]
}

export interface SkillReviewService {
  settings(): ReviewSettings
  agentFolders(): readonly AgentSkillFolders[]
  update(patch: ReviewSettingsPatch): Promise<ReviewSettings>
  skills(): Promise<SkillRow[]>
  setAutoUpdate(name: string, autoUpdate: boolean): Promise<SkillRow>
  adopt(path: string, name?: string): Promise<SkillRow>
  release(name: string): Promise<void>
  sources(): Promise<SourceRow[]>
  addSource(request: AddSourceRequest): Promise<SourceRow>
  syncSource(name: string): Promise<SourceRow>
  syncSources(): Promise<SourceRow[]>
  resetSource(name: string): Promise<SourceRow>
  removeSource(name: string): Promise<void>
  subscribeSources(listener: () => void): () => void
  snapshots(): Promise<SkillSnapshot[]>
  restore(skill: string, id: string): Promise<{ readonly restored: SkillSnapshot; readonly backup: SkillSnapshot }>
  log(session?: string): readonly ReviewLogEntry[]
  state(): ReviewState
  subscribe(listener: (entry: ReviewLogEntry) => void): () => void
  toolCalls(session: string): number
}
