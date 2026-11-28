import { join } from 'node:path'
import { AgentsService, SessionsService } from '@mishu/acp-runtime'
import { defineService, serialQueue } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'
import { Reviewer } from './reviewer.ts'
import type { SkillReviewService } from './service.ts'
import { agentHomes, loadSettings } from './settings.ts'
import type { ReviewSettings } from './settings.ts'

export { AddSourceRequest, AdoptRequest, AutoUpdateRequest, ResetSourceRequest, RestoreRequest, SkillReviewError } from './service.ts'
export type { OutcomeKind, ReviewLogEntry, ReviewState, SkillReviewService, SkillRow, SkillSnapshot, SourceRow, SourceSkill, SourceStatus } from './service.ts'
export type { Requirement } from './requirements.ts'
export { DEFAULT_PROMPT } from './prompt.ts'
export { ReviewSettings, ReviewSettingsPatch } from './settings.ts'
export type { AgentSkillFolders } from './settings.ts'

export const SkillReviewKey = defineService('skillReview', (value): value is SkillReviewService => value instanceof Reviewer)

export interface SkillReviewOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
  readonly idleFallbackMs?: number
}

const THIRTY_MINUTES = 30 * 60 * 1000

export const SETTINGS_ROUTE = '/api/skill-review/settings'

function sectionPayload(settings: ReviewSettings) {
  return {
    title: 'Self-improvement',
    page: { id: 'skills', label: 'Skills', icon: 'book-open' },
    settings,
    routes: {
      settings: SETTINGS_ROUTE,
      skills: '/api/skill-review/skills',
      snapshots: '/api/skill-review/snapshots',
      sources: '/api/skill-review/sources',
      log: '/api/skill-review/log',
      state: '/api/skill-review/state',
    },
  }
}

export function skillReview({ dataDir, env = process.env, idleFallbackMs }: SkillReviewOptions): BuiltinPlugin {
  const fallback = idleFallbackMs ?? (Number(env['MISHU_SKILL_REVIEW_IDLE_MS']) || THIRTY_MINUTES)
  return {
    description: 'Reviews finished sessions and saves what the agent learned as skills.',
    provides: [SkillReviewKey],
    inject: [AgentsService, SessionsService],
    async apply(ctx) {
      const dir = join(dataDir, 'skill-review')
      const settings = await loadSettings(join(dir, 'settings.json'), dataDir, agentHomes(env))
      let published: (() => Promise<void>) | null = null
      const serial = serialQueue()
      const publish = (current: ReviewSettings): Promise<void> =>
        serial(async () => {
          await published?.()
          published = ctx.contribute('settings.section', { id: 'self-improvement', order: 20, payload: sectionPayload(current) })
        })
      const reviewer = new Reviewer({
        sessions: ctx.use(SessionsService),
        agents: ctx.use(AgentsService),
        dir,
        snapshotsDir: join(dataDir, 'skill-snapshots'),
        sourcesDir: join(dataDir, 'skill-sources'),
        env,
        settings,
        idleFallbackMs: fallback,
        onSettings: publish,
      })
      await reviewer.start()
      await publish(settings)
      ctx.provide(SkillReviewKey, reviewer)
      ctx.effect(() => () => {
        reviewer.close()
      })
    },
  }
}
