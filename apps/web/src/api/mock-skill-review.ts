import { createMockSources } from './mock-skill-sources.ts'
import type { AgentSkillFolders, ReviewLogEntry, ReviewSettings, SkillReviewApi, SkillReviewFrame, SkillRow, SkillSnapshot } from './skill-review.ts'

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
  publishTo: ['/Users/demo/.claude/skills', '/Users/demo/.agents/skills', '/Users/demo/.pi/agent/skills'],
  userRegistry: '/Users/demo/.claude/state/skill-provenance.json',
  sourceSyncHours: 6,
  writingSkill: 'paper-writing',
  prompt: 'Review this session for anything worth keeping in the skill library.\nEnd with one short line saying what you saved, or that nothing was worth saving.',
}

const AGENT_FOLDERS: AgentSkillFolders[] = [
  { agent: 'claude', label: 'Claude Code', reads: ['/Users/demo/.claude/skills'] },
  { agent: 'codex', label: 'Codex', reads: ['/Users/demo/.agents/skills'] },
  { agent: 'opencode', label: 'OpenCode', reads: ['/Users/demo/.agents/skills'] },
  { agent: 'pi', label: 'Pi', reads: ['/Users/demo/.pi/agent/skills', '/Users/demo/.agents/skills'] },
]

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
    { name: 'rebuild-app-from-spec-document', owner: 'agent', autoUpdate: true, lastChange: change('Fix flaky retry test', 9 * MINUTE), blockedIn: [], unreadableIn: [], adoptedFrom: null, ownerFrom: 'mishu', source: null },
    { name: 'vitest-fake-timers', owner: 'agent', autoUpdate: true, lastChange: change('Add backoff jitter option', 3 * HOUR), blockedIn: ['/Users/demo/.claude/skills'], unreadableIn: [], adoptedFrom: null, ownerFrom: 'mishu', source: null },
    { name: 'dotfiles', owner: 'user', autoUpdate: true, lastChange: null, blockedIn: [], unreadableIn: [], adoptedFrom: null, ownerFrom: 'mishu', source: null },
    { name: 'release-checklist', owner: 'user', autoUpdate: false, lastChange: null, blockedIn: [], unreadableIn: [], adoptedFrom: null, ownerFrom: 'mishu', source: null },
    { name: 'paper-writing', owner: 'user', autoUpdate: true, lastChange: change('Tighten the abstract', 2 * HOUR), blockedIn: [], unreadableIn: [], adoptedFrom: '/Users/demo/.zcode/skills/paper-writing', ownerFrom: 'user-registry', source: null },
  ]
}

function seedSnapshots(now: number): SkillSnapshot[] {
  return [{ skill: 'paper-writing', id: '20261113T100000000Z', at: new Date(now - 2 * HOUR).toISOString(), session: 's-abstract', reason: 'review', files: 34 }]
}

export function createMockSkillReview(clock: () => number): SkillReviewApi {
  const now = clock()
  let settings = DEFAULT_SETTINGS
  let skills = seedSkills(now)
  let snapshots = seedSnapshots(now)
  const log = seedLog(now)
  const watchers = new Set<{ onState(frame: SkillReviewFrame): void }>()
  const sources = createMockSources(clock, () => { announce() })
  const frame = (): SkillReviewFrame => ({ settings, agentFolders: AGENT_FOLDERS, log, skills: [...skills, ...sources.skillRows()], sources: sources.list(), snapshots })
  function announce() {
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
    adopt(path, name) {
      const chosen = name ?? path.split('/').filter((part) => part !== '').at(-1) ?? ''
      if (skills.some((skill) => skill.name === chosen)) return Promise.reject(new Error(`mock: ${chosen} is already taken by a different skill`))
      const row: SkillRow = { name: chosen, owner: 'user', autoUpdate: false, lastChange: null, blockedIn: [], unreadableIn: [], adoptedFrom: path, ownerFrom: 'mishu', source: null }
      skills = [...skills, row]
      announce()
      return Promise.resolve(row)
    },
    release(name) {
      skills = skills.filter((skill) => skill.name !== name)
      announce()
      return Promise.resolve()
    },
    addSource: (request) => sources.add(request),
    syncSource: (name) => sources.sync(name),
    syncSources: () => sources.syncAll(),
    resetSource: (name) => sources.reset(name),
    removeSource: (name) => sources.remove(name),
    restore(skill, id) {
      const restored = snapshots.find((snapshot) => snapshot.skill === skill && snapshot.id === id)
      if (restored === undefined) return Promise.reject(new Error(`mock: no snapshot ${id} of ${skill}`))
      const backup: SkillSnapshot = { skill, id: '20261113T120000000Z', at: new Date(now).toISOString(), session: null, reason: 'before-restore', files: restored.files }
      snapshots = [backup, ...snapshots]
      announce()
      return Promise.resolve({ restored, backup })
    },
  }
}
