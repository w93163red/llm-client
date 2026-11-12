import type { ReviewLogEntry, ReviewSettings, SkillReviewApi, SkillReviewFrame, SkillRow } from './skill-review.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const DEFAULT_SETTINGS: ReviewSettings = {
  enabled: true,
  threshold: 15,
  style: 'inline',
  waitUntilIdle: true,
  reviewModel: null,
  includeSubagents: false,
  skipNonInteractive: true,
  bodyLimit: 24_000,
  refsLimit: 40_000,
  library: '/Users/demo/Library/Application Support/Mishu/skills',
  publishTo: ['/Users/demo/.claude/skills', '/Users/demo/.agents/skills'],
  prompt: 'Review this session for anything worth keeping in the skill library.\nEnd with one short line saying what you saved, or that nothing was worth saving.',
}

function seedLog(now: number): ReviewLogEntry[] {
  const entry = (id: string, session: string, agent: string, title: string, agoMs: number, kind: ReviewLogEntry['outcome']['kind'], skills: string[], line: string): ReviewLogEntry => ({
    id,
    at: new Date(now - agoMs).toISOString(),
    session,
    agent,
    title,
    toolCalls: 17,
    style: 'inline',
    outcome: { kind, skills },
    line,
    reply: '',
  })
  return [
    entry('r-3', 's-zod', 'claude', 'Migrate config loader to zod', 2 * 24 * HOUR, 'nothing', [], 'Skill review: nothing saved'),
    entry('r-2', 's-jitter', 'opencode', 'Add backoff jitter option', 3 * HOUR, 'saved', ['vitest-fake-timers'], 'Skill review: saved vitest-fake-timers'),
    entry('r-1', 's-fix-flaky', 'claude', 'Fix flaky retry test', 9 * MINUTE, 'patched', ['rebuild-app-from-spec-document'], 'Skill review: patched rebuild-app-from-spec-document'),
  ]
}

function seedSkills(now: number): SkillRow[] {
  const change = (summary: string, agoMs: number): SkillRow['lastChange'] => ({ at: new Date(now - agoMs).toISOString(), summary })
  return [
    { name: 'rebuild-app-from-spec-document', owner: 'agent', autoUpdate: true, lastChange: change('Fix flaky retry test', 9 * MINUTE), blockedIn: [], unreadableIn: [] },
    { name: 'vitest-fake-timers', owner: 'agent', autoUpdate: true, lastChange: change('Add backoff jitter option', 3 * HOUR), blockedIn: ['/Users/demo/.claude/skills'], unreadableIn: [] },
    { name: 'dotfiles', owner: 'user', autoUpdate: true, lastChange: null, blockedIn: [], unreadableIn: [] },
    { name: 'release-checklist', owner: 'user', autoUpdate: false, lastChange: null, blockedIn: [], unreadableIn: [] },
  ]
}

export function createMockSkillReview(now: number): SkillReviewApi {
  let settings = DEFAULT_SETTINGS
  let skills = seedSkills(now)
  const log = seedLog(now)
  const watchers = new Set<{ onState(frame: SkillReviewFrame): void }>()
  const frame = (): SkillReviewFrame => ({ settings, log, skills })
  const announce = () => {
    for (const watcher of watchers) watcher.onState(frame())
  }
  return {
    watch(handlers) {
      watchers.add(handlers)
      queueMicrotask(() => { if (watchers.has(handlers)) handlers.onState(frame()) })
      return () => { watchers.delete(handlers) }
    },
    updateSettings(patch) {
      settings = { ...settings, ...patch }
      announce()
      return Promise.resolve(settings)
    },
    setAutoUpdate(name, autoUpdate) {
      const row = skills.find((skill) => skill.name === name)
      if (row === undefined) return Promise.reject(new Error(`mock: no skill ${name}`))
      const changed = { ...row, autoUpdate }
      skills = skills.map((skill) => (skill === row ? changed : skill))
      announce()
      return Promise.resolve(changed)
    },
  }
}
