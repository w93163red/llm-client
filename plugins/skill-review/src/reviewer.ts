import { randomUUID } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentRegistry, SessionService, SideTurn } from '@mishu/acp-runtime'
import { supportsFork } from '@mishu/protocol'
import type { PermissionOptionKind, SessionView, TranscriptEvent } from '@mishu/protocol'
import { ReviewLogEntry } from './service.ts'
import type { OutcomeKind, ReviewState, SkillReviewService, SkillRow } from './service.ts'
import { judge, loadRegistry, saveRegistry, skillOf, snapshot } from './library.ts'
import type { Judgement, Registry } from './library.ts'
import { occupiedFolders, publish } from './publish.ts'
import type { Failure, Occupancy } from './publish.ts'
import { buildDigest, buildReviewPrompt, REVIEW_DISPLAY } from './prompt.ts'
import type { Ownership } from './prompt.ts'
import { SkillReviewError } from './service.ts'
import { SessionTracker } from './tracker.ts'
import type { TrackerSignal } from './tracker.ts'
import { ReviewSettings, readJson, writeJson } from './settings.ts'
import type { ReviewSettingsPatch } from './settings.ts'

export interface ReviewerOptions {
  readonly sessions: SessionService
  readonly agents: AgentRegistry
  readonly dir: string
  readonly settings: ReviewSettings
  readonly idleFallbackMs: number
  readonly clock?: () => number
  readonly onProblem?: (message: string) => void
  readonly onSettings?: (settings: ReviewSettings) => Promise<void>
}

interface Job {
  readonly session: string
  readonly toolCalls: number
  readonly queuedAt: number
}

type Interruption = 'user-message' | 'agent-cancelled' | 'closed'

type Phase = 'snapshot' | 'prompting' | 'concluding'

interface Running {
  readonly session: string
  readonly toolCalls: number
  phase: Phase
  side: SideTurn | null
  interruption: Interruption | null
}

const LOG_LIMIT = 200
const READ_ONLY_KINDS = new Set(['read', 'search', 'think', 'fetch'])
const NON_INTERACTIVE_MODES = new Set(['headless', 'scheduled'])

function shouldRestoreToolCalls(interruption: Interruption | null, failed: boolean): boolean {
  switch (interruption) {
    case 'user-message':
    case 'closed':
      return false
    case 'agent-cancelled':
      return true
    case null:
      return failed
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function finalReply(events: readonly TranscriptEvent[]): string {
  const last = events.findLast((event) => event.kind === 'assistant')
  return last?.kind === 'assistant' ? last.text.trim().split('\n').at(-1) ?? '' : ''
}

function outcomeOf(judgement: Judgement): { kind: OutcomeKind; skills: string[] } {
  const saved = judgement.created
  const patched = judgement.patched.map((p) => p.skill)
  if (saved.length > 0) return { kind: 'saved', skills: [...saved, ...patched] }
  if (patched.length > 0) return { kind: 'patched', skills: patched }
  const proposed = judgement.reverted.filter((r) => r.why === 'user-owned').map((r) => r.skill)
  if (proposed.length > 0) return { kind: 'proposed', skills: proposed }
  const blocked = judgement.reverted.map((r) => r.skill)
  if (blocked.length > 0) return { kind: 'blocked', skills: blocked }
  return { kind: 'nothing', skills: [] }
}

function lineFor(kind: OutcomeKind, skills: readonly string[], detail: string): string {
  const names = skills.join(', ')
  switch (kind) {
    case 'saved':
      return `Skill review: saved ${names}`
    case 'patched':
      return `Skill review: patched ${names}`
    case 'proposed':
      return `Skill review: proposed a change to ${names}`
    case 'blocked':
      return `Skill review: refused a change to ${names}`
    case 'nothing':
      return 'Skill review: nothing saved'
    case 'cancelled':
      return 'Skill review: cancelled'
    case 'failed':
      return `Skill review: failed (${detail})`
  }
}

export class Reviewer implements SkillReviewService {
  readonly #sessions: SessionService
  readonly #agents: AgentRegistry
  readonly #dir: string
  readonly #idleFallbackMs: number
  readonly #clock: () => number
  readonly #onProblem: (message: string) => void
  readonly #onSettings: (settings: ReviewSettings) => Promise<void>
  readonly #trackers = new Map<string, SessionTracker>()
  readonly #jobs = new Map<string, Job>()
  readonly #listeners = new Set<(entry: ReviewLogEntry) => void>()
  #settings: ReviewSettings
  #registry: Registry = {}
  #log: ReviewLogEntry[] = []
  #running: Running | null = null
  #timer: NodeJS.Timeout | undefined
  #stopObserving: (() => void) | null = null
  #closed = false
  #queue: Promise<unknown> = Promise.resolve()

  constructor(options: ReviewerOptions) {
    this.#sessions = options.sessions
    this.#agents = options.agents
    this.#dir = options.dir
    this.#settings = options.settings
    this.#idleFallbackMs = options.idleFallbackMs
    this.#clock = options.clock ?? Date.now
    this.#onProblem = options.onProblem ?? ((message) => { console.error(message) })
    this.#onSettings = options.onSettings ?? (() => Promise.resolve())
  }

  async start(): Promise<void> {
    this.#registry = await loadRegistry(this.#path('provenance.json'))
    await this.#publish()
    const stored = await readJson(this.#path('log.json'))
    const parsed = ReviewLogEntry.array().safeParse(stored)
    this.#log = parsed.success ? parsed.data : []
    for (const session of this.#sessions.list()) {
      const tracker = new SessionTracker()
      for (const event of this.#sessions.events(session.id)) tracker.feed(event, this.#settings.library, this.#settings.threshold)
      this.#trackers.set(session.id, tracker)
    }
    this.#stopObserving = this.#sessions.observe((id, events) => {
      try {
        this.#observe(id, events)
      } catch (error) {
        this.#onProblem(`skill-review: ${errorText(error)}`)
      }
    })
  }

  close(): void {
    this.#closed = true
    this.#stopObserving?.()
    clearTimeout(this.#timer)
    void this.#stopForClose()
  }

  settings(): ReviewSettings {
    return this.#settings
  }

  async update(patch: ReviewSettingsPatch): Promise<ReviewSettings> {
    const merged = ReviewSettings.safeParse({ ...this.#settings, ...patch })
    if (!merged.success) throw new SkillReviewError('bad-request', merged.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    await mkdir(merged.data.library, { recursive: true })
    this.#settings = merged.data
    await this.#persist('settings.json', merged.data)
    await this.#publish()
    await this.#onSettings(merged.data)
    this.#pump()
    return merged.data
  }

  #occupancy(): Promise<Occupancy> {
    return occupiedFolders(this.#settings.library, this.#settings.publishTo)
  }

  #cannotRead(failures: readonly Failure[]): void {
    for (const { folder, error } of failures) this.#onProblem(`skill-review: could not read ${folder}: ${errorText(error)}`)
  }

  #cannotWrite(name: string): (error: unknown) => void {
    return (error) => {
      this.#onProblem(`skill-review: could not write ${name}: ${errorText(error)}`)
    }
  }

  #cannotLink(failures: readonly Failure[]): void {
    for (const { folder, error } of failures) this.#onProblem(`skill-review: could not link skills into ${folder}: ${errorText(error)}`)
  }

  async skills(): Promise<SkillRow[]> {
    const files = await snapshot(this.#settings.library)
    const names = new Set([...files.keys()].filter((f) => f.endsWith('/SKILL.md')).map(skillOf))
    const occupancy = await this.#occupancy()
    const rows: SkillRow[] = []
    for (const name of [...names].sort()) rows.push(await this.#row(name, occupancy))
    return rows
  }

  async setAutoUpdate(name: string, autoUpdate: boolean): Promise<SkillRow> {
    const files = await snapshot(this.#settings.library)
    if (!files.has(`${name}/SKILL.md`)) throw new SkillReviewError('not-found', `no skill ${name}`)
    const entry = this.#registry[name] ?? { createdBy: 'user' as const, autoUpdate: false }
    this.#registry = { ...this.#registry, [name]: { ...entry, autoUpdate } }
    await this.#persistRegistry()
    return this.#row(name, await this.#occupancy())
  }

  log(session?: string): readonly ReviewLogEntry[] {
    return session === undefined ? this.#log : this.#log.filter((entry) => entry.session === session)
  }

  state(): ReviewState {
    return {
      running: this.#running?.session ?? null,
      queued: [...this.#jobs.values()].map((job) => ({ session: job.session, since: new Date(job.queuedAt).toISOString() })),
    }
  }

  subscribe(listener: (entry: ReviewLogEntry) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  toolCalls(session: string): number {
    return this.#trackers.get(session)?.count ?? 0
  }

  #path(name: string): string {
    return join(this.#dir, name)
  }

  #serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task)
    this.#queue = run.catch(() => undefined)
    return run
  }

  #persist(name: string, value: unknown): Promise<void> {
    return this.#serial(() => writeJson(this.#path(name), value))
  }

  #persistRegistry(): Promise<void> {
    return this.#serial(() => saveRegistry(this.#path('provenance.json'), this.#registry))
  }

  async #row(name: string, { occupied, unreadable }: Occupancy): Promise<SkillRow> {
    const entry = this.#registry[name]
    const lastChange = entry?.lastChange ?? (await this.#fileTime(name))
    const blockedIn = occupied.filter((o) => o.skill === name).map((o) => o.folder)
    return { name, owner: entry?.createdBy ?? 'user', autoUpdate: entry?.autoUpdate ?? false, lastChange, blockedIn, unreadableIn: unreadable.map((u) => u.folder) }
  }

  #publish(): Promise<void> {
    return this.#serial(async () => {
      const { library, publishTo } = this.#settings
      const { unreadable, unwritable } = await publish(library, publishTo)
      this.#cannotRead(unreadable)
      this.#cannotLink(unwritable)
    })
  }

  async #fileTime(name: string): Promise<SkillRow['lastChange']> {
    try {
      const info = await stat(join(this.#settings.library, name, 'SKILL.md'))
      return { at: info.mtime.toISOString(), summary: 'Edited by you' }
    } catch {
      return null
    }
  }

  #observe(id: string, events: readonly TranscriptEvent[]): void {
    let tracker = this.#trackers.get(id)
    if (!tracker) {
      tracker = new SessionTracker()
      this.#trackers.set(id, tracker)
    }
    const { library, threshold } = this.#settings
    let signal: TrackerSignal = null
    for (const event of events) {
      if (event.kind === 'user' && event.origin !== 'skill-review' && this.#running?.session === id) void this.#cancelRunning(tracker)
      signal = tracker.feed(event, library, threshold) ?? signal
    }
    if (signal === 'due' && this.#eligible(id)) {
      this.#jobs.set(id, { session: id, toolCalls: tracker.count, queuedAt: this.#jobs.get(id)?.queuedAt ?? this.#clock() })
    }
    if (events.some((event) => event.kind === 'status' && event.status.state === 'idle')) this.#pump()
  }

  #eligible(id: string): boolean {
    const { enabled, includeSubagents, skipNonInteractive } = this.#settings
    if (!enabled || this.#closed) return false
    const session = this.#sessions.get(id)
    if (!session) return false
    if (session.parent !== undefined && !includeSubagents) return false
    if (NON_INTERACTIVE_MODES.has(session.appMode) && skipNonInteractive) return false
    return true
  }

  #busy(session?: string): boolean {
    return this.#sessions.list().some((s) => (session === undefined || s.id === session) && (s.status === 'running' || s.status === 'needs-permission'))
  }

  #pump(): void {
    if (this.#running !== null || this.#closed) return
    if (!this.#settings.enabled) {
      this.#jobs.clear()
      return
    }
    clearTimeout(this.#timer)
    let nextWake = Infinity
    for (const job of this.#jobs.values()) {
      if (this.#settings.style === 'inline' && this.#busy(job.session)) continue
      const waits = this.#settings.style === 'fork' && this.#settings.waitUntilIdle && this.#busy()
      const deadline = job.queuedAt + this.#idleFallbackMs
      if (waits && this.#clock() < deadline) {
        nextWake = Math.min(nextWake, deadline)
        continue
      }
      this.#jobs.delete(job.session)
      this.#running = { session: job.session, toolCalls: job.toolCalls, phase: 'snapshot', side: null, interruption: null }
      void this.#execute(job).finally(() => {
        this.#running = null
        this.#pump()
      })
      return
    }
    if (nextWake !== Infinity) this.#timer = setTimeout(() => { this.#pump() }, Math.max(0, nextWake - this.#clock()))
  }

  async #cancelRunning(tracker: SessionTracker): Promise<void> {
    const running = this.#running
    if (!running || running.phase === 'concluding') return
    running.interruption = 'user-message'
    tracker.restore(running.toolCalls)
    await this.#cancelSide(running.side)
  }

  #stopForClose(): Promise<void> {
    const running = this.#running
    if (running === null || running.phase === 'concluding') return Promise.resolve()
    if (running.phase === 'prompting' && running.side === null) return Promise.resolve()
    running.interruption ??= 'closed'
    return this.#cancelSide(running.side)
  }

  async #cancelSide(side: SideTurn | null | undefined): Promise<void> {
    try {
      await side?.cancel()
    } catch (error) {
      this.#onProblem(`skill-review: could not cancel the review: ${errorText(error)}`)
    }
  }

  #ownership(): Ownership {
    const entries = Object.entries(this.#registry)
    return {
      agent: entries.filter(([, e]) => e.createdBy === 'agent').map(([name]) => name),
      user: entries.filter(([, e]) => e.createdBy === 'user' && !e.autoUpdate).map(([name]) => name),
      autoUpdate: entries.filter(([, e]) => e.createdBy === 'user' && e.autoUpdate).map(([name]) => name),
    }
  }

  async #execute(job: Job): Promise<void> {
    const view = this.#sessions.get(job.session)
    if (!view) return
    const settings = this.#settings
    const tracker = this.#trackers.get(job.session)
    const running = this.#running
    if (!tracker || !running) return
    const style: ReviewLogEntry['style'] = settings.style === 'inline' ? 'inline' : supportsFork(this.#agents.get(view.agent)?.capabilities) ? 'fork' : 'fresh'
    if (style !== 'inline') tracker.reset()
    const before = await snapshot(settings.library)
    const marker = this.#sessions.events(job.session).length
    const prompt = buildReviewPrompt({
      template: settings.prompt,
      toolCalls: job.toolCalls,
      library: settings.library,
      bodyLimit: settings.bodyLimit,
      refsLimit: settings.refsLimit,
      ownership: this.#ownership(),
      ...(style === 'fresh' ? { digest: buildDigest(this.#sessions.events(job.session)) } : {}),
    })
    let reply = ''
    let failure: string | null = null
    try {
      if (style === 'inline') {
        await this.#sessions.load(job.session)
        if (running.interruption === null) {
          running.phase = 'prompting'
          const turn = await this.#sessions.prompt(job.session, prompt, REVIEW_DISPLAY, 'skill-review')
          const result = await turn.done
          if (result.kind === 'failed') failure = result.message
          reply = finalReply(this.#sessions.events(job.session).slice(marker))
        }
      } else {
        const side = await this.#sessions.sideTurn(job.session, {
          prompt,
          mode: style === 'fork' ? 'fork' : 'fresh',
          decide: (request) => this.#decide(request),
          ...(settings.reviewModel === null ? {} : { model: settings.reviewModel }),
        })
        running.side = side
        running.phase = 'prompting'
        if (running.interruption !== null) await this.#cancelSide(side)
        const result = await side.done
        if (result.kind === 'failed') failure = result.message
        reply = finalReply(side.events)
        if (result.kind === 'stopped' && result.stopReason === 'cancelled') running.interruption ??= 'agent-cancelled'
      }
    } catch (error) {
      failure = errorText(error)
    }
    running.phase = 'concluding'
    if (shouldRestoreToolCalls(running.interruption, failure !== null)) tracker.restore(job.toolCalls)
    await this.#conclude(job, view, style, before, reply, failure, running.interruption)
  }

  #decide(request: { toolKind: string | undefined; title: string; rawInput: unknown }): PermissionOptionKind {
    if (request.toolKind !== undefined && READ_ONLY_KINDS.has(request.toolKind)) return 'allow_once'
    const text = `${request.title}\n${JSON.stringify(request.rawInput ?? '')}`
    return text.includes(`${this.#settings.library}/`) ? 'allow_once' : 'reject_once'
  }

  async #conclude(job: Job, view: SessionView, style: ReviewLogEntry['style'], before: Awaited<ReturnType<typeof snapshot>>, reply: string, failure: string | null, interruption: Interruption | null): Promise<void> {
    const at = new Date(this.#clock()).toISOString()
    const id = randomUUID()
    const proposals = join(this.#dir, 'proposals', id)
    const keptFiles: string[] = []
    const after = await snapshot(this.#settings.library)
    const judgement = await judge(this.#settings.library, before, after, this.#registry, this.#settings, async (file, content) => {
      const path = join(proposals, file)
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, content)
      keptFiles.push(file)
    })
    const applied = [...judgement.created, ...judgement.patched.map((p) => p.skill)]
    for (const skill of applied) {
      const previous = this.#registry[skill]
      this.#registry = {
        ...this.#registry,
        [skill]: { ...(previous ?? { createdBy: 'agent' as const, autoUpdate: true }), lastChange: { at, summary: view.title, session: job.session } },
      }
    }
    if (applied.length > 0) await this.#persistRegistry().catch(this.#cannotWrite('provenance.json'))
    await this.#publish()
    const outcome = failure !== null ? { kind: 'failed' as const, skills: [] } : interruption !== null ? { kind: 'cancelled' as const, skills: [] } : outcomeOf(judgement)
    const entry: ReviewLogEntry = {
      id,
      at,
      session: job.session,
      agent: view.agent,
      title: view.title,
      toolCalls: job.toolCalls,
      style,
      outcome,
      line: lineFor(outcome.kind, outcome.skills, failure ?? ''),
      reply,
      ...(keptFiles.length > 0 ? { proposals } : {}),
    }
    this.#log = [...this.#log, entry].slice(-LOG_LIMIT)
    await this.#persist('log.json', this.#log).catch(this.#cannotWrite('log.json'))
    for (const listener of this.#listeners) listener(entry)
  }
}
