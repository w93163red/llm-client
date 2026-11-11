import { defineService, hasMethods } from '@mishu/plugin-host'
import { z } from 'zod'
import type { ReviewSettings, ReviewSettingsPatch } from './settings.ts'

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

export interface SkillRow {
  readonly name: string
  readonly owner: 'agent' | 'user'
  readonly autoUpdate: boolean
  readonly lastChange: { readonly at: string; readonly summary: string; readonly session?: string } | null
}

export interface ReviewState {
  readonly running: string | null
  readonly queued: readonly { readonly session: string; readonly since: string }[]
}

export interface SkillReviewService {
  settings(): ReviewSettings
  update(patch: ReviewSettingsPatch): Promise<ReviewSettings>
  skills(): Promise<SkillRow[]>
  setAutoUpdate(name: string, autoUpdate: boolean): Promise<SkillRow>
  log(session?: string): readonly ReviewLogEntry[]
  state(): ReviewState
  subscribe(listener: (entry: ReviewLogEntry) => void): () => void
  toolCalls(session: string): number
}

export const SkillReviewKey = defineService('skillReview', (value): value is SkillReviewService =>
  hasMethods(value, ['settings', 'update', 'skills', 'setAutoUpdate', 'log', 'state', 'subscribe', 'toolCalls']),
)
