import type { AddSourceRequest, Requirement, SkillRow, SourceRow, SourceSkill } from './skill-review.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const CLONES = '/Users/demo/Library/Application Support/Mishu/skill-sources'
const NOT_A_SKILL_NAME = 'the folder name is not a skill name (lowercase letters, digits and hyphens)'

interface MockSource {
  row: SourceRow
  remote: string
}

const linked = (name: string): SourceSkill => ({ name, linked: true, conflict: null })
const found = (tool: string, path: string, needs: string[]): Requirement => ({ tool, found: true, path, needs })
const missing = (tool: string, needs: string[]): Requirement => ({ tool, found: false, path: null, needs })

function seed(now: number): MockSource[] {
  const ago = (ms: number) => new Date(now - ms).toISOString()
  const base = { branch: 'main', checkedOut: 'main', subfolder: 'skills', ahead: 0, behind: 0, error: null, syncing: false, skipped: [], requirements: [] }
  return [
    {
      remote: 'e07b3a95c1d84f62a9b0d3c5e7f1a2b4c6d8e0f1',
      row: {
        ...base,
        name: 'paper-auto-research',
        url: 'git@github.com:ying-selab/paper-auto-research.git',
        commit: 'c7577f8a21b94de0f35a6c1d82e47b09a3f5d612',
        status: 'behind',
        behind: 2,
        lastFetchAt: ago(3 * HOUR),
        skills: [linked('paper-orchestra'), linked('peer-review-drafting'), linked('scholar-peer')],
        skipped: [{ folder: '_drafts', why: NOT_A_SKILL_NAME }],
        requirements: [found('uv', '/opt/homebrew/bin/uv', ['paper-orchestra']), missing('latexmk', ['paper-orchestra', 'peer-review-drafting'])],
      },
    },
    {
      remote: '5b2f9d10a7c3e48b61d0f2a9c4e8b7135d6a0c94',
      row: {
        ...base,
        name: 'team-skills',
        url: 'https://git.example.com/team/skills.git',
        commit: '5b2f9d10a7c3e48b61d0f2a9c4e8b7135d6a0c94',
        status: 'dirty',
        lastFetchAt: ago(25 * MINUTE),
        skills: [linked('lint-triage'), { name: 'dotfiles', linked: false, conflict: 'dotfiles is already a skill in your library' }],
      },
    },
    {
      remote: '90d41c6e3b7a58f20e1c9d4b6a3f7285e0c1d9b3',
      row: {
        ...base,
        name: 'shared-prompts',
        url: 'git@git.example.com:ml/shared-prompts.git',
        branch: 'dev',
        checkedOut: 'dev',
        subfolder: 'agent-skills',
        commit: '3fa86d29c0e17b45d8a2f6c93b01e4d7a5c8f260',
        status: 'diverged',
        ahead: 1,
        behind: 2,
        lastFetchAt: ago(HOUR + 10 * MINUTE),
        skills: [linked('commit-style')],
        requirements: [found('node', '/usr/local/bin/node', ['commit-style'])],
      },
    },
    {
      remote: 'a8c3e61f09d25b74c1e8f3a60d92b5c7e4f10a38',
      row: {
        ...base,
        name: 'notes-skills',
        url: 'ssh://git@notes.example.net/me/notes.git',
        branch: null,
        commit: 'a8c3e61f09d25b74c1e8f3a60d92b5c7e4f10a38',
        status: 'current',
        lastFetchAt: ago(2 * 24 * HOUR),
        error: 'Could not fetch: git@notes.example.net: Permission denied (publickey).',
        skills: [],
      },
    },
  ]
}

function nameOf(request: AddSourceRequest): string {
  if (request.name !== undefined) return request.name
  const last = request.url.replace(/\/+$/, '').split(/[/:]/).at(-1) ?? ''
  return last.replace(/\.git$/, '').toLowerCase()
}

export interface MockSources {
  list(): SourceRow[]
  skillRows(): SkillRow[]
  add(request: AddSourceRequest): Promise<SourceRow>
  sync(name: string): Promise<SourceRow>
  syncAll(): Promise<SourceRow[]>
  reset(name: string): Promise<SourceRow>
  remove(name: string): Promise<void>
}

export function createMockSources(now: () => number, changed: () => void): MockSources {
  let sources = seed(now())
  let fetches = 0
  const find = (name: string): MockSource => {
    const match = sources.find((source) => source.row.name === name)
    if (match === undefined) throw new Error(`no skill source ${name}`)
    return match
  }
  const replace = (source: MockSource, patch: Partial<SourceRow>): SourceRow => {
    const row = { ...source.row, ...patch }
    sources = sources.map((current) => (current === source ? { ...source, row } : current))
    changed()
    return row
  }
  const fetched = () => new Date(now()).toISOString()
  const syncOne = (source: MockSource): SourceRow => {
    const { status } = source.row
    const fastForward = status === 'behind' || status === 'current'
    return replace(source, fastForward ? { commit: source.remote, status: 'current', behind: 0, lastFetchAt: fetched() } : { lastFetchAt: fetched() })
  }
  const attempt = <T>(work: () => T): Promise<T> => {
    try {
      return Promise.resolve(work())
    } catch (failure) {
      return Promise.reject(failure instanceof Error ? failure : new Error(String(failure)))
    }
  }
  return {
    list: () => sources.map((source) => source.row),
    skillRows: () =>
      sources.flatMap(({ row }) =>
        row.skills
          .filter((skill) => skill.linked)
          .map((skill): SkillRow => ({
            name: skill.name,
            owner: 'user',
            autoUpdate: false,
            lastChange: null,
            blockedIn: [],
            unreadableIn: [],
            adoptedFrom: `${CLONES}/${row.name}/${row.subfolder}/${skill.name}`,
            ownerFrom: 'source',
            source: row.name,
          })),
      ),
    add: (request) =>
      attempt(() => {
        const name = nameOf(request)
        if (name === '') throw new Error(`${request.url} cannot be turned into a source name. Give one: lowercase letters, digits, dots, hyphens and underscores.`)
        if (sources.some((source) => source.row.name === name)) throw new Error(`a source named ${name} already exists`)
        if (request.url.includes('unreachable')) throw new Error(`could not clone ${request.url}: repository not found`)
        fetches += 1
        const commit = `d${String(fetches)}`.padEnd(40, '7e1a4c93b0f2')
        const row: SourceRow = {
          name,
          url: request.url,
          branch: request.branch ?? null,
          checkedOut: request.branch ?? 'main',
          subfolder: request.subfolder ?? 'skills',
          commit,
          status: 'current',
          ahead: 0,
          behind: 0,
          lastFetchAt: fetched(),
          error: null,
          syncing: false,
          skills: [linked(`${name}-starter`)],
          skipped: [],
          requirements: [],
        }
        sources = [...sources, { row, remote: commit }]
        changed()
        return row
      }),
    sync: (name) => attempt(() => syncOne(find(name))),
    syncAll: () =>
      attempt(() => {
        for (const source of [...sources]) syncOne(source)
        return sources.map((source) => source.row)
      }),
    reset: (name) =>
      attempt(() => {
        const source = find(name)
        return replace(source, { commit: source.remote, status: 'current', ahead: 0, behind: 0, lastFetchAt: fetched() })
      }),
    remove: (name) =>
      attempt(() => {
        const source = find(name)
        sources = sources.filter((current) => current !== source)
        changed()
      }),
  }
}
