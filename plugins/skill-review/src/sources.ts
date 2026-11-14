import { lstat, mkdir, readdir, readlink, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { serialQueue } from '@mishu/plugin-host'
import { z } from 'zod'
import { adopt, inside } from './adopt.ts'
import { hasCode, realPathOf } from './fs-codes.ts'
import type { Git } from './git.ts'
import { SKILL_NAME } from './library.ts'
import { checkRequirements, scanDeclared } from './requirements.ts'
import type { Declared } from './requirements.ts'
import { SkillReviewError } from './service.ts'
import type { AddSourceRequest, SourceRow, SourceSkill, SourceStatus } from './service.ts'
import { readJson, writeJson } from './settings.ts'

export const DEFAULT_SUBFOLDER = 'skills'

const SOURCE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/

const SourceRecord = z.object({
  name: z.string(),
  url: z.string(),
  branch: z.string().nullable(),
  subfolder: z.string(),
  lastFetch: z.object({ at: z.string(), error: z.string().nullable() }).nullable(),
})
type SourceRecord = z.infer<typeof SourceRecord>

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function sourceNameFor(url: string): string {
  const last = url.replace(/[/\\]+$/, '').split(/[/:\\]/).at(-1) ?? ''
  return last.replace(/\.git$/i, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64)
}

function hasSpaceOrControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 32 || code === 127) return true
  }
  return false
}

function checkedUrl(raw: string): string {
  const url = raw.trim()
  if (url === '' || url.startsWith('-') || hasSpaceOrControl(url)) throw new SkillReviewError('bad-request', `${raw} is not a git URL`)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new SkillReviewError('bad-request', `${url} is not a git URL`)
    }
    const web = parsed.protocol === 'http:' || parsed.protocol === 'https:'
    if (parsed.password !== '' || (web && parsed.username !== '')) {
      throw new SkillReviewError('bad-request', 'Leave the password or token out of the URL. Mishu runs your own git, so your ssh agent or credential helper signs in.')
    }
  }
  return url
}

function checkedBranch(branch: string | undefined): string | null {
  if (branch === undefined) return null
  if (!BRANCH_NAME.test(branch) || branch.includes('..') || branch.endsWith('/') || branch.endsWith('.lock')) throw new SkillReviewError('bad-request', `${branch} is not a branch name`)
  return branch
}

function checkedSubfolder(subfolder: string | undefined): string {
  const cleaned = normalize((subfolder ?? DEFAULT_SUBFOLDER).trim() || DEFAULT_SUBFOLDER).replace(/[/\\]+$/, '') || '.'
  if (isAbsolute(cleaned) || cleaned.split(/[/\\]/).includes('..')) throw new SkillReviewError('bad-request', `${subfolder ?? ''} must be a folder inside the repository`)
  return cleaned.split(sep).join('/')
}

interface Inspection {
  readonly exists: boolean
  readonly commit: string | null
  readonly branch: string | null
  readonly ahead: number
  readonly behind: number
  readonly dirty: boolean
  readonly error: string | null
}

const ABSENT: Inspection = { exists: false, commit: null, branch: null, ahead: 0, behind: 0, dirty: false, error: null }

function statusOf({ exists, branch, dirty, ahead, behind, error }: Inspection): SourceStatus {
  if (!exists) return 'missing'
  if (error !== null) return 'unreadable'
  if (branch === null) return 'detached'
  if (dirty) return 'dirty'
  if (ahead > 0 && behind > 0) return 'diverged'
  if (ahead > 0) return 'ahead'
  return behind > 0 ? 'behind' : 'current'
}

interface Folders {
  readonly present: boolean
  readonly skills: readonly { readonly name: string; readonly path: string }[]
  readonly skipped: readonly { readonly folder: string; readonly why: string }[]
}

export interface SkillSourcesOptions {
  readonly file: string
  readonly root: string
  readonly library: () => string
  readonly git: Git
  readonly pathEnv: string | undefined
  readonly clock: () => number
  readonly exclusive: <T>(work: () => Promise<T>) => Promise<T>
  readonly changed: () => Promise<void>
  readonly onProblem: (message: string) => void
}

interface Link {
  readonly name: string
  readonly target: string
  readonly source: string | null
}

export class SkillSources {
  readonly #options: SkillSourcesOptions
  readonly #queue = serialQueue()
  readonly #syncing = new Set<string>()
  readonly #declared = new Map<string, { readonly key: string; readonly tools: readonly Declared[] }>()
  #records: SourceRecord[] = []
  #timer: NodeJS.Timeout | undefined
  #hours = 0
  #stopped = false

  constructor(options: SkillSourcesOptions) {
    this.#options = options
  }

  async start(hours: number): Promise<void> {
    const parsed = SourceRecord.array().safeParse(await readJson(this.#options.file))
    this.#records = parsed.success ? parsed.data : []
    this.schedule(hours)
    void this.syncAll().catch((error: unknown) => {
      this.#options.onProblem(`skill-review: could not sync the skill sources: ${errorText(error)}`)
    })
  }

  schedule(hours: number): void {
    clearTimeout(this.#timer)
    this.#hours = hours
    if (hours <= 0 || this.#stopped) return
    this.#timer = setTimeout(() => {
      void this.syncAll()
        .catch((error: unknown) => {
          this.#options.onProblem(`skill-review: could not sync the skill sources: ${errorText(error)}`)
        })
        .finally(() => {
          this.schedule(this.#hours)
        })
    }, hours * 3_600_000)
    this.#timer.unref()
  }

  stop(): void {
    this.#stopped = true
    clearTimeout(this.#timer)
  }

  idle(): Promise<void> {
    return this.#queue(() => Promise.resolve())
  }

  #dir(name: string): string {
    return join(this.#options.root, name)
  }

  #record(name: string): SourceRecord {
    const record = this.#records.find((r) => r.name === name)
    if (record === undefined) throw new SkillReviewError('not-found', `no skill source ${name}`)
    return record
  }

  #save(): Promise<void> {
    return writeJson(this.#options.file, this.#records).catch((error: unknown) => {
      this.#options.onProblem(`skill-review: could not write ${this.#options.file}: ${errorText(error)}`)
    })
  }

  #fetched(name: string, error: string | null): Promise<void> {
    this.#records = this.#records.map((r) => (r.name === name ? { ...r, lastFetch: { at: new Date(this.#options.clock()).toISOString(), error } } : r))
    return this.#save()
  }

  async #inspect(record: SourceRecord): Promise<Inspection> {
    const dir = this.#dir(record.name)
    if (!(await stat(join(dir, '.git')).catch(() => null))) return ABSENT
    const { git } = this.#options
    try {
      const commit = (await git.run(dir, ['rev-parse', '--verify', 'HEAD'])).trim()
      const branch = (await git.run(dir, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim() || null
      const dirty = (await git.run(dir, ['status', '--porcelain', '--untracked-files=no'])).trim() !== ''
      if (branch === null) return { exists: true, commit, branch, ahead: 0, behind: 0, dirty, error: null }
      const [ahead = 0, behind = 0] = (await git.run(dir, ['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`])).trim().split(/\s+/).map(Number)
      return { exists: true, commit, branch, ahead, behind, dirty, error: null }
    } catch (error) {
      return { ...ABSENT, exists: true, error: errorText(error) }
    }
  }

  async #folders(record: SourceRecord): Promise<Folders> {
    const clone = this.#dir(record.name)
    const skillsDir = resolve(clone, record.subfolder)
    const realClone = await realPathOf(clone)
    let names: string[]
    try {
      names = (await readdir(skillsDir)).filter((name) => !name.startsWith('.')).sort()
    } catch (error) {
      if (hasCode(error, 'ENOENT', 'ENOTDIR')) return { present: false, skills: [], skipped: [] }
      throw error
    }
    const skills: { name: string; path: string }[] = []
    const skipped: { folder: string; why: string }[] = []
    for (const name of names) {
      const real = await realPathOf(join(skillsDir, name))
      if (real === null || realClone === null || !(await stat(real)).isDirectory()) continue
      if (!inside(realClone, real)) {
        skipped.push({ folder: name, why: 'it points outside the repository' })
        continue
      }
      if (!(await stat(join(real, 'SKILL.md')).then((s) => s.isFile(), () => false))) continue
      if (!SKILL_NAME.test(name)) {
        skipped.push({ folder: name, why: 'the folder name is not a skill name (lowercase letters, digits and hyphens)' })
        continue
      }
      skills.push({ name, path: real })
    }
    return { present: true, skills, skipped }
  }

  async #links(): Promise<Link[]> {
    const library = this.#options.library()
    const realRoot = await realPathOf(this.#options.root)
    const bases = realRoot === null ? [this.#options.root] : [this.#options.root, realRoot]
    const links: Link[] = []
    for (const name of await readdir(library).catch(() => [])) {
      if (name.startsWith('.')) continue
      const path = join(library, name)
      if (!(await lstat(path)).isSymbolicLink()) continue
      const target = resolve(dirname(path), await readlink(path))
      const base = bases.find((b) => inside(b, target) && target !== b)
      links.push({ name, target, source: base === undefined ? null : (relative(base, target).split(sep)[0] ?? null) })
    }
    return links
  }

  async owned(): Promise<Map<string, string>> {
    const owned = new Map<string, string>()
    for (const { name, source } of await this.#links()) if (source !== null) owned.set(name, source)
    return owned
  }

  async #skillStatus(skill: { readonly name: string; readonly path: string }): Promise<SourceSkill> {
    const link = join(this.#options.library(), skill.name)
    const entry = await lstat(link).catch(() => null)
    if (entry === null) return { name: skill.name, linked: false, conflict: null }
    if (!entry.isSymbolicLink()) return { name: skill.name, linked: false, conflict: `${skill.name} is already a skill in your library` }
    const target = await realPathOf(link)
    if (target === skill.path) return { name: skill.name, linked: true, conflict: null }
    const other = (await this.#links()).find((l) => l.name === skill.name)?.source ?? null
    return { name: skill.name, linked: false, conflict: other === null ? `${skill.name} is already adopted from ${target ?? 'a folder that no longer exists'}` : `${skill.name} also comes from the source ${other}` }
  }

  async #row(record: SourceRecord): Promise<SourceRow> {
    const inspection = await this.#inspect(record)
    const folders = inspection.exists ? await this.#folders(record).catch((): Folders => ({ present: false, skills: [], skipped: [] })) : { present: false, skills: [], skipped: [] }
    const skills: SourceSkill[] = []
    for (const skill of folders.skills) skills.push(await this.#skillStatus(skill))
    const key = `${inspection.commit ?? ''}:${folders.skills.map((s) => s.name).join(',')}`
    const clone = this.#dir(record.name)
    const cached = this.#declared.get(record.name)
    const declared = cached?.key === key ? cached.tools : inspection.exists && folders.present ? await scanDeclared({ root: clone, skillsDir: resolve(clone, record.subfolder), skills: folders.skills.map((s) => s.name) }) : []
    this.#declared.set(record.name, { key, tools: declared })
    const error = record.lastFetch?.error ?? inspection.error ?? (inspection.exists && !folders.present ? `The repository has no ${record.subfolder}/ folder.` : null)
    return {
      name: record.name,
      url: record.url,
      branch: record.branch,
      subfolder: record.subfolder,
      checkedOut: inspection.branch,
      commit: inspection.commit,
      status: statusOf(inspection),
      ahead: inspection.ahead,
      behind: inspection.behind,
      lastFetchAt: record.lastFetch?.at ?? null,
      error,
      syncing: this.#syncing.has(record.name),
      skills,
      skipped: folders.skipped,
      requirements: await checkRequirements(declared, this.#options.pathEnv),
    }
  }

  list(): Promise<SourceRow[]> {
    return Promise.all(this.#records.map((record) => this.#row(record)))
  }

  async #reconcile(record: SourceRecord): Promise<void> {
    const library = this.#options.library()
    const { skills } = await this.#folders(record).catch(() => ({ skills: [] as Folders['skills'] }))
    const wanted = new Map(skills.map((skill) => [skill.name, skill.path]))
    for (const link of await this.#links()) {
      if (link.source !== record.name) continue
      const path = wanted.get(link.name)
      if (path === undefined || resolve(link.target) !== path) await rm(join(library, link.name))
    }
    for (const skill of skills) {
      try {
        await adopt(library, skill.path, skill.name)
      } catch (error) {
        if (!(error instanceof SkillReviewError && error.code === 'bad-request')) throw error
      }
    }
  }

  async #ensureCloned(record: SourceRecord): Promise<void> {
    const dir = this.#dir(record.name)
    if (await stat(join(dir, '.git')).catch(() => null)) return
    await mkdir(this.#options.root, { recursive: true })
    await rm(dir, { recursive: true, force: true })
    await this.#options.git.clone(record.url, dir, record.branch)
  }

  async #fastForward(record: SourceRecord): Promise<string | null> {
    const inspection = await this.#inspect(record)
    if (inspection.error !== null) return inspection.error
    if (inspection.branch === null || inspection.dirty || inspection.ahead > 0 || inspection.behind === 0) return null
    try {
      await this.#options.git.run(this.#dir(record.name), ['merge', '--ff-only', `origin/${inspection.branch}`])
      return null
    } catch (error) {
      return errorText(error)
    }
  }

  async #syncOne(name: string): Promise<void> {
    const record = this.#record(name)
    this.#syncing.add(name)
    try {
      let failure: string | null = null
      try {
        await this.#ensureCloned(record)
        await this.#options.git.run(this.#dir(name), ['fetch', '--quiet', 'origin'])
      } catch (error) {
        failure = errorText(error)
      }
      await this.#options.exclusive(async () => {
        if (!(await this.#inspect(record)).exists) return
        failure ??= await this.#fastForward(record)
        try {
          await this.#reconcile(record)
        } catch (error) {
          failure ??= errorText(error)
        }
      })
      await this.#fetched(name, failure)
    } finally {
      this.#syncing.delete(name)
    }
    await this.#options.changed()
  }

  async #rowOf(name: string): Promise<SourceRow> {
    return this.#row(this.#record(name))
  }

  async sync(name: string): Promise<SourceRow> {
    this.#record(name)
    return this.#queue(async () => {
      await this.#syncOne(name)
      return this.#rowOf(name)
    })
  }

  syncAll(): Promise<SourceRow[]> {
    return this.#queue(async () => {
      for (const { name } of this.#records) await this.#syncOne(name)
      return this.list()
    })
  }

  async add(request: AddSourceRequest): Promise<SourceRow> {
    const url = checkedUrl(request.url)
    const branch = checkedBranch(request.branch)
    const subfolder = checkedSubfolder(request.subfolder)
    const name = request.name ?? sourceNameFor(url)
    if (!SOURCE_NAME.test(name)) throw new SkillReviewError('bad-request', `${name || url} cannot be turned into a source name. Give one: lowercase letters, digits, dots, hyphens and underscores.`)
    return this.#queue(async () => {
      if (this.#records.some((r) => r.name === name)) throw new SkillReviewError('bad-request', `a source named ${name} already exists`)
      const dir = this.#dir(name)
      if (await lstat(dir).catch(() => null)) throw new SkillReviewError('bad-request', `${dir} already exists, so ${name} cannot be cloned there`)
      try {
        await mkdir(this.#options.root, { recursive: true })
        await this.#options.git.clone(url, dir, branch)
      } catch (error) {
        await rm(dir, { recursive: true, force: true })
        throw new SkillReviewError('bad-request', `could not clone ${url}: ${errorText(error)}`)
      }
      this.#records = [...this.#records, { name, url, branch, subfolder, lastFetch: null }]
      await this.#syncOne(name)
      return this.#rowOf(name)
    })
  }

  async reset(name: string): Promise<SourceRow> {
    this.#record(name)
    return this.#queue(async () => {
      const record = this.#record(name)
      const dir = this.#dir(name)
      this.#syncing.add(name)
      try {
        await this.#ensureCloned(record)
        await this.#options.git.run(dir, ['fetch', '--quiet', 'origin'])
        await this.#options.exclusive(async () => {
          const { branch } = await this.#inspect(record)
          if (branch === null) throw new SkillReviewError('bad-request', `${name} is not on a branch, so there is no remote branch to reset to`)
          await this.#options.git.run(dir, ['reset', '--hard', `origin/${branch}`])
          await this.#options.git.run(dir, ['clean', '-fd'])
          await this.#reconcile(record)
        })
        await this.#fetched(name, null)
      } catch (error) {
        if (error instanceof SkillReviewError) throw error
        await this.#fetched(name, errorText(error))
        throw new SkillReviewError('bad-request', `could not reset ${name}: ${errorText(error)}`)
      } finally {
        this.#syncing.delete(name)
      }
      await this.#options.changed()
      return this.#rowOf(name)
    })
  }

  async remove(name: string): Promise<void> {
    this.#record(name)
    return this.#queue(async () => {
      await this.#options.exclusive(async () => {
        const library = this.#options.library()
        for (const link of await this.#links()) if (link.source === name) await rm(join(library, link.name))
        const dir = this.#dir(name)
        if (!inside(this.#options.root, dir) || dir === this.#options.root) throw new SkillReviewError('bad-request', `${dir} is outside the skill source folder`)
        await rm(dir, { recursive: true, force: true })
        this.#records = this.#records.filter((r) => r.name !== name)
        this.#declared.delete(name)
        await this.#save()
      })
      await this.#options.changed()
    })
  }
}
