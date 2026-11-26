import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { LatexBuild, LatexBuildRequest, LatexEngine, LatexIssue, LatexProject, LatexState, MarkdownDocument, MarkdownListResponse, PdfFile, PdfListResponse, SourcePeek, SynctexHit, SynctexQuery, WritingSettings, WritingSettingsPatch } from '@mishu/protocol'
import { runLatexmk, locateOutputs } from './build.ts'
import type { BuildSpec } from './build.ts'
import { ConfineError, confine } from './confine.ts'
import { listPdfs, openablePdf, peekSource } from './files.ts'
import { listMarkdown, openableMedia, readMarkdown } from './markdown.ts'
import type { OpenableMedia } from './markdown.ts'
import { parseLatexLog, parseLatexmkFailure } from './log-parser.ts'
import { parseMagicComments } from './magic.ts'
import { detectProject, rcOutDir } from './project.ts'
import { applyPatch, loadSettings, saveSettings } from './settings.ts'
import { synctexEdit } from './synctex.ts'
import { findTex, toolsView } from './tools.ts'
import type { TexPaths } from './tools.ts'

const WATCHED = /\.(tex|bib|sty|cls)$/i
const SKIPPED_SEGMENTS = new Set(['node_modules', '.git', '.hg', '.svn'])
const PROJECT_TTL_MS = 3000
const MAX_ISSUES = 300

export class WritingError extends Error {
  readonly code: 'not-found' | 'bad-request' | 'forbidden' | 'conflict'

  constructor(code: WritingError['code'], message: string) {
    super(message)
    this.name = 'WritingError'
    this.code = code
  }
}

export interface WritingSessions {
  get(id: string): { readonly cwd: string } | undefined
}

export interface WritingServiceOptions {
  readonly sessions: WritingSessions
  readonly settingsPath: string
  readonly env: NodeJS.ProcessEnv
  readonly platform?: NodeJS.Platform
  readonly debounceMs?: number
  readonly now?: () => number
}

interface Entry {
  readonly cwd: string
  project: { readonly at: number; readonly value: LatexProject | null } | undefined
  root: string | undefined
  engine: LatexEngine | undefined
  build: LatexBuild | undefined
  run: number
  controller: AbortController | undefined
  current: Promise<void>
  watcher: FSWatcher | undefined
  timer: NodeJS.Timeout | undefined
}

function toWritingError(error: unknown): unknown {
  return error instanceof ConfineError ? new WritingError(error.code, error.message) : error
}

export class WritingService {
  readonly #options: WritingServiceOptions
  readonly #entries = new Map<string, Entry>()
  readonly #folderTails = new Map<string, Promise<unknown>>()
  readonly #now: () => number
  #settings: WritingSettings
  #tex: { readonly at: number; readonly value: TexPaths | null } | undefined

  private constructor(options: WritingServiceOptions, settings: WritingSettings) {
    this.#options = options
    this.#settings = settings
    this.#now = options.now ?? Date.now
  }

  static async open(options: WritingServiceOptions): Promise<WritingService> {
    return new WritingService(options, await loadSettings(options.settingsPath))
  }

  settings(): WritingSettings {
    return this.#settings
  }

  async updateSettings(patch: WritingSettingsPatch): Promise<WritingSettings> {
    this.#settings = applyPatch(this.#settings, patch)
    await saveSettings(this.#options.settingsPath, this.#settings)
    if (!this.#settings.autoBuild || patch.buildDir !== undefined) for (const entry of this.#entries.values()) this.#disarm(entry)
    for (const entry of this.#entries.values()) entry.project = undefined
    return this.#settings
  }

  async pdfs(sessionId: string): Promise<PdfListResponse> {
    return listPdfs(this.#cwd(sessionId))
  }

  async pdfFile(sessionId: string, path: string): Promise<{ readonly real: string; readonly relative: string; readonly size: number; readonly mtimeMs: number }> {
    return openablePdf(this.#cwd(sessionId), path).catch((error: unknown) => { throw toWritingError(error) })
  }

  async pdfInfo(sessionId: string, path: string): Promise<PdfFile> {
    const file = await this.pdfFile(sessionId, path)
    return { path: file.relative, size: file.size, mtimeMs: file.mtimeMs }
  }

  async markdowns(sessionId: string): Promise<MarkdownListResponse> {
    return listMarkdown(this.#cwd(sessionId))
  }

  async markdown(sessionId: string, path: string, known: string | undefined): Promise<MarkdownDocument> {
    return readMarkdown(this.#cwd(sessionId), path, known).catch((error: unknown) => { throw toWritingError(error) })
  }

  async media(sessionId: string, path: string): Promise<OpenableMedia> {
    return openableMedia(this.#cwd(sessionId), path).catch((error: unknown) => { throw toWritingError(error) })
  }

  async source(sessionId: string, path: string, line: number): Promise<SourcePeek> {
    return peekSource(this.#cwd(sessionId), path, line).catch((error: unknown) => { throw toWritingError(error) })
  }

  async state(sessionId: string): Promise<LatexState> {
    const entry = this.#entry(sessionId)
    const tex = await this.#texPaths()
    const project = await this.#project(entry)
    const root = this.#pickRoot(entry, project, undefined)
    this.#arm(sessionId, entry, project, tex)
    const build = await this.#view(entry, root, tex)
    return { tools: toolsView(tex, this.#options.platform ?? process.platform), project, root, build, settings: this.#settings }
  }

  async build(sessionId: string, request: LatexBuildRequest): Promise<LatexState> {
    const entry = this.#entry(sessionId)
    const tex = await this.#texPaths()
    if (tex === null) throw new WritingError('conflict', 'no TeX distribution was found on PATH')
    const project = await this.#project(entry)
    if (request.root !== undefined) {
      const confined = await confine(entry.cwd, request.root).catch((error: unknown) => { throw toWritingError(error) })
      if (!confined.relative.endsWith('.tex')) throw new WritingError('bad-request', 'the root must be a .tex file')
      entry.root = confined.relative
    }
    if (request.engine !== undefined) entry.engine = request.engine
    await this.#start(sessionId, entry, project, tex)
    return this.state(sessionId)
  }

  cancel(sessionId: string): void {
    const entry = this.#entries.get(sessionId)
    if (entry?.controller === undefined || entry.build?.state !== 'building') return
    entry.controller.abort()
  }

  async synctex(sessionId: string, query: SynctexQuery): Promise<SynctexHit | null> {
    if (!this.#settings.synctex) throw new WritingError('conflict', 'SyncTeX is switched off in the Writing settings')
    const tex = await this.#texPaths()
    if (tex?.synctex === undefined || tex.synctex === null) throw new WritingError('conflict', 'the synctex command was not found on PATH')
    const cwd = this.#cwd(sessionId)
    const pdf = await openablePdf(cwd, query.pdf).catch((error: unknown) => { throw toWritingError(error) })
    const hit = await synctexEdit(tex.synctex, pdf.real, query, this.#options.env).catch(() => null)
    if (hit === null) return null
    const inside = relative(pdf.root, hit.input)
    if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..') return null
    const real = await realpath(hit.input).catch(() => null)
    if (real === null || relative(pdf.root, real).startsWith('..')) return null
    return { path: relative(pdf.root, real).split(sep).join('/'), line: hit.line, column: hit.column }
  }

  forget(sessionId: string): void {
    const entry = this.#entries.get(sessionId)
    if (entry === undefined) return
    this.#disarm(entry)
    entry.controller?.abort()
    this.#entries.delete(sessionId)
  }

  async close(): Promise<void> {
    const pending = [...this.#entries.values()].map((entry) => {
      this.#disarm(entry)
      entry.controller?.abort()
      return entry.current
    })
    this.#entries.clear()
    await Promise.allSettled(pending)
  }

  #cwd(sessionId: string): string {
    const session = this.#options.sessions.get(sessionId)
    if (session === undefined) throw new WritingError('not-found', `no session ${sessionId}`)
    return session.cwd
  }

  #entry(sessionId: string): Entry {
    const existing = this.#entries.get(sessionId)
    if (existing !== undefined) return existing
    const entry: Entry = { cwd: this.#cwd(sessionId), project: undefined, root: undefined, engine: undefined, build: undefined, run: 0, controller: undefined, current: Promise.resolve(), watcher: undefined, timer: undefined }
    this.#entries.set(sessionId, entry)
    return entry
  }

  async #texPaths(): Promise<TexPaths | null> {
    const now = this.#now()
    if (this.#tex !== undefined && now - this.#tex.at < PROJECT_TTL_MS) return this.#tex.value
    const value = await findTex(this.#options.env)
    this.#tex = { at: now, value }
    return value
  }

  async #project(entry: Entry): Promise<LatexProject | null> {
    const now = this.#now()
    if (entry.project !== undefined && now - entry.project.at < PROJECT_TTL_MS) return entry.project.value
    const value = await detectProject(entry.cwd, this.#settings.buildDir)
    entry.project = { at: now, value }
    return value
  }

  #pickRoot(entry: Entry, project: LatexProject | null, requested: string | undefined): string | null {
    const wanted = requested ?? entry.root
    if (wanted !== undefined && (project?.roots.some((root) => root.path === wanted) ?? false)) return wanted
    if (wanted !== undefined && project === null) return wanted
    return project?.roots[0]?.path ?? null
  }

  async #plan(entry: Entry, root: string | null): Promise<{ readonly spec: BuildSpec; readonly engineSource: LatexBuild['engineSource'] }> {
    const cwd = await realpath(entry.cwd)
    const absolute = root === null ? cwd : resolve(cwd, root)
    const rootDir = root === null ? cwd : dirname(absolute)
    const head = root === null ? '' : await readFile(absolute, 'utf8').then((text) => text.slice(0, 64 * 1024), () => '')
    const magic = parseMagicComments(head)
    const engineSource = magic.engine !== null ? 'magic-comment' : entry.engine !== undefined ? 'session' : 'default'
    const engine = magic.engine ?? entry.engine ?? this.#settings.engine
    const rc = await readFile(join(rootDir, 'latexmkrc'), 'utf8').catch(() => readFile(join(rootDir, '.latexmkrc'), 'utf8').catch(() => ''))
    const rcDir = rcOutDir(rc)
    return {
      engineSource,
      spec: { rootDir, rootFile: root === null ? null : basename(absolute), engine, outDir: rcDir ?? this.#settings.buildDir, passOutDir: rcDir === null, synctex: this.#settings.synctex },
    }
  }

  async #view(entry: Entry, root: string | null, tex: TexPaths | null): Promise<LatexBuild> {
    const { spec, engineSource } = await this.#plan(entry, root)
    const current = entry.build
    if (current !== undefined && current.state === 'building') return { ...current, engine: spec.engine, engineSource }
    if (current !== undefined && current.root === root) return { ...current, engine: spec.engine, engineSource }
    const found = tex === null ? { pdf: null, log: null } : await locateOutputs(spec, 0)
    const pdf = found.pdf === null ? null : await this.#pdfView(entry, found.pdf)
    return { state: 'idle', startedAt: null, finishedAt: null, root, engine: spec.engine, engineSource, pdf, synctex: pdf !== null && (await this.#hasSynctex(entry, pdf)), issues: [], output: '', run: current?.run ?? 0 }
  }

  async #hasSynctex(entry: Entry, pdf: PdfFile): Promise<boolean> {
    const base = join(entry.cwd, pdf.path.replace(/\.pdf$/i, ''))
    return (await stat(`${base}.synctex.gz`).catch(() => null)) !== null || (await stat(`${base}.synctex`).catch(() => null)) !== null
  }

  async #pdfView(entry: Entry, pdf: { readonly path: string; readonly size: number; readonly mtimeMs: number }): Promise<PdfFile | null> {
    const cwd = await realpath(entry.cwd)
    const confined = await confine(cwd, pdf.path).catch(() => null)
    return confined === null ? null : { path: confined.relative, size: pdf.size, mtimeMs: pdf.mtimeMs }
  }

  async #start(sessionId: string, entry: Entry, project: LatexProject | null, tex: TexPaths): Promise<void> {
    const root = this.#pickRoot(entry, project, undefined)
    const { spec, engineSource } = await this.#plan(entry, root)
    entry.controller?.abort()
    const previous = entry.current
    const controller = new AbortController()
    entry.controller = controller
    const run = ++entry.run
    const base = { startedAt: this.#now(), root, engine: spec.engine, engineSource, run }
    entry.project = undefined
    entry.build = { ...base, state: 'building', finishedAt: null, pdf: entry.build?.pdf ?? null, synctex: false, issues: [], output: '' }
    const folderTail = this.#folderTails.get(spec.rootDir) ?? Promise.resolve()
    const mine = (async () => {
      await Promise.all([previous, folderTail])
      if (entry.run !== run) return
      try {
        const outcome = await runLatexmk(tex.latexmk, spec, this.#options.env, controller.signal)
        if (entry.run !== run || this.#entries.get(sessionId) !== entry) return
        const cwd = await realpath(entry.cwd)
        const found = outcome.pdf === null ? null : await this.#pdfView(entry, outcome.pdf)
        const pdf = found ?? entry.build?.pdf ?? null
        entry.build = {
          ...base,
          state: outcome.end,
          finishedAt: this.#now(),
          pdf,
          synctex: pdf !== null && (await this.#hasSynctex(entry, pdf)),
          issues: this.#issues(outcome.log, outcome.output, outcome.end === 'failed', spec, cwd),
          output: outcome.output,
        }
      } catch (error) {
        if (entry.run !== run) return
        const message = error instanceof Error ? error.message : 'the build could not start'
        entry.build = { ...base, state: 'failed', finishedAt: this.#now(), pdf: entry.build?.pdf ?? null, synctex: false, issues: [{ level: 'error', message, file: null, line: null }], output: '' }
      }
    })()
    entry.current = mine
    this.#folderTails.set(spec.rootDir, mine)
    void mine.finally(() => { if (this.#folderTails.get(spec.rootDir) === mine) this.#folderTails.delete(spec.rootDir) })
  }

  #issues(log: string | null, output: string, failed: boolean, spec: BuildSpec, projectDir: string): LatexIssue[] {
    const parsed = log === null ? [] : parseLatexLog(log, { rootDir: spec.rootDir, projectDir })
    const extra = failed && !parsed.some((issue) => issue.level === 'error') ? parseLatexmkFailure(output) : []
    const all = [...parsed, ...extra]
    if (failed && !all.some((issue) => issue.level === 'error')) all.push({ level: 'error', message: 'latexmk failed. See the output below.', file: null, line: null })
    return all.slice(0, MAX_ISSUES)
  }

  #arm(sessionId: string, entry: Entry, project: LatexProject | null, tex: TexPaths | null): void {
    if (!this.#settings.autoBuild || entry.watcher !== undefined || project === null || tex === null) return
    const { buildDir } = this.#settings
    try {
      entry.watcher = watch(entry.cwd, { recursive: true, persistent: false }, (_event, name) => {
        if (name === null || !WATCHED.test(name)) return
        const segments = name.split(sep)
        if (segments.some((segment) => SKIPPED_SEGMENTS.has(segment) || segment === buildDir)) return
        entry.project = undefined
        clearTimeout(entry.timer)
        entry.timer = setTimeout(() => { void this.#autoBuild(sessionId, entry) }, this.#options.debounceMs ?? 600)
      })
      entry.watcher.on('error', () => { this.#disarm(entry) })
    } catch {
      entry.watcher = undefined
    }
  }

  #disarm(entry: Entry): void {
    clearTimeout(entry.timer)
    entry.timer = undefined
    entry.watcher?.close()
    entry.watcher = undefined
  }

  async #autoBuild(sessionId: string, entry: Entry): Promise<void> {
    if (this.#entries.get(sessionId) !== entry || !this.#settings.autoBuild) return
    const tex = await this.#texPaths()
    if (tex === null) return
    const project = await this.#project(entry)
    if (project === null) return
    await this.#start(sessionId, entry, project, tex)
  }
}
