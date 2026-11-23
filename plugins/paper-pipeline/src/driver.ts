import { createHash } from 'node:crypto'
import type { SessionService } from '@mishu/acp-runtime'
import type { CommsState } from '@mishu/agent-comms'
import { PaperRoleId, PaperRoleSide, PaperStageId } from '@mishu/protocol'
import type { AgentId, PaperGate, PaperSettings, SessionView, TranscriptEvent, TurnOutcome } from '@mishu/protocol'
import type { RunRecord, RunRegistry } from './runs.ts'
import { SESSION_KEY } from './upstream.ts'
import type { NextStep, Upstream, UpstreamSession } from './upstream.ts'

export const ATTEMPTS_BEFORE_STALLED = 2

const KEY_LINE = /^Paper run step (\S+) \((candidate|critic|refine)\)$/

export interface StepKey {
  readonly pass: number
  readonly stage: PaperStageId
  readonly round: number
  readonly role: PaperRoleId
  readonly task?: string
}

// A role session carries its step key on the first line of its task, so a restart finds it again (Argo's pod-per-node-id check).
// The key is next's session key; a rerun for an invalid artifact adds `~<hash of the error>`. The side is per session,
// not per role: the Limitation Extractor is the candidate in round 0 and the refine step after it.
export const keyLine = (key: string, side: PaperRoleSide): string => `Paper run step ${key} (${side})`

export function headOf(session: Pick<SessionView, 'delegation'>): { readonly key: string; readonly side: PaperRoleSide } | undefined {
  const match = KEY_LINE.exec(session.delegation?.prompt.split('\n', 1)[0] ?? '')
  const side = PaperRoleSide.safeParse(match?.[2])
  return match?.[1] === undefined || !side.success ? undefined : { key: match[1], side: side.data }
}

export const keyOf = (session: Pick<SessionView, 'delegation'>): string | undefined => headOf(session)?.key

export function parseKey(text: string): StepKey | undefined {
  const match = SESSION_KEY.exec(text.split('~', 1)[0] ?? text)
  const stage = PaperStageId.safeParse(match?.[2])
  const role = PaperRoleId.safeParse(match?.[4])
  if (match === null || !stage.success || !role.success) return undefined
  return { pass: Number(match[1]), stage: stage.data, round: Number(match[3]), role: role.data, ...(match[5] === undefined ? {} : { task: match[5] }) }
}

const stepOfKey = (key: string): string => key.split('~', 1)[0] ?? key

const retryKey = (key: string, error: string): string => `${key}~${createHash('sha256').update(error).digest('hex').slice(0, 8)}`

// How the first turn after the task ended, or undefined while it runs.
export function taskOutcome(events: readonly TranscriptEvent[]): TurnOutcome | undefined {
  const task = events.find((e) => e.kind === 'user')
  if (task === undefined) return undefined
  const end = events.find((e) => e.seq > task.seq && e.kind === 'status' && e.status.state === 'idle')
  return end?.kind === 'status' && end.status.state === 'idle' ? end.status.stopReason : undefined
}

export const taskEnded = (events: readonly TranscriptEvent[]): boolean => taskOutcome(events) !== undefined

export function hasEnded(session: SessionView, events: readonly TranscriptEvent[]): boolean {
  return session.delegation?.endedAt !== undefined || taskEnded(events)
}

const roleTitle = (role: PaperRoleId): string => `${role.charAt(0).toUpperCase()}${role.slice(1).replace(/-/g, ' ')}`

export interface RunState {
  readonly next?: NextStep | undefined
  readonly gates: readonly PaperGate[]
  readonly finished: boolean
}

interface Ticker {
  state: RunState
  ticking: Promise<void> | undefined
  again: boolean
}

interface Work {
  readonly key: string
  readonly session: UpstreamSession
}

export interface DriverDeps {
  readonly sessions: SessionService
  readonly comms: CommsState
  readonly upstream: Upstream
  readonly registry: RunRegistry
  readonly settings: () => PaperSettings
  readonly onChange: () => void
  readonly onProblem?: (message: string) => void
}

const problem = (id: string, message: string): PaperGate => ({ kind: 'problem', id, message })

export class Driver {
  readonly #deps: DriverDeps
  readonly #tickers = new Map<string, Ticker>()
  readonly #watched = new Map<string, { readonly run: string; readonly stop: () => void }>()
  readonly #inFlight = new Set<Promise<unknown>>()
  #stopRemoved: () => void = () => undefined
  #disposed = false
  readonly #unknownRoles = new Set<PaperRoleId>()
  // Every tick waits for the previous instance's ticks and askAgent calls, so a kick right after an enable cannot race one.
  readonly #ready: Promise<void>

  constructor(deps: DriverDeps, previous?: Driver) {
    this.#deps = deps
    this.#ready = previous?.settled() ?? Promise.resolve()
  }

  // Reconciles every run, as at a server start or an enable. Waits for the previous instance's work first.
  start(): Promise<void> {
    this.#stopRemoved = this.#deps.sessions.onSessionRemoved((id) => {
      const watched = this.#watched.get(id)
      if (watched === undefined) return
      this.#unwatch(id)
      void this.kick(watched.run)
    })
    return this.#track(
      (async () => {
        await this.#ready
        await Promise.all(this.#deps.registry.list().map((run) => this.kick(run.id)))
      })(),
    )
  }

  state(run: string): RunState {
    return this.#tickers.get(run)?.state ?? { gates: [], finished: false }
  }

  openGates(): number {
    return [...this.#tickers.values()].reduce((sum, ticker) => sum + ticker.state.gates.length, 0)
  }

  kick(run: string): Promise<void> {
    if (this.#disposed) return Promise.resolve()
    const ticker = this.#ticker(run)
    ticker.again = true
    ticker.ticking ??= this.#track(this.#drain(run, ticker))
    return ticker.ticking
  }

  // One tick at a time per run; a kick that lands during a tick runs one more tick after it.
  async #drain(run: string, ticker: Ticker): Promise<void> {
    await this.#ready
    try {
      while (this.#takeAgain(ticker)) {
        ticker.state = await this.#tick(run, ticker.state)
        if (!this.#disposed) this.#deps.onChange()
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.#deps.onProblem?.(`paper run ${run}: ${message}`)
      ticker.state = { next: ticker.state.next, gates: [problem('tick', message)], finished: false }
      if (!this.#disposed) this.#deps.onChange()
    } finally {
      ticker.ticking = undefined
    }
  }

  #takeAgain(ticker: Ticker): boolean {
    const again = ticker.again && !this.#disposed
    ticker.again = false
    return again
  }

  async settled(): Promise<void> {
    while (this.#inFlight.size > 0) await Promise.allSettled([...this.#inFlight])
  }

  async dispose(): Promise<void> {
    this.#disposed = true
    this.#stopRemoved()
    for (const id of [...this.#watched.keys()]) this.#unwatch(id)
    await this.settled()
  }

  keyedChildren(record: RunRecord): SessionView[] {
    return this.#deps.sessions
      .list()
      .filter((s) => s.parent === record.session && keyOf(s) !== undefined)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  #ticker(run: string): Ticker {
    const existing = this.#tickers.get(run)
    if (existing) return existing
    const created: Ticker = { state: { gates: [], finished: false }, ticking: undefined, again: false }
    this.#tickers.set(run, created)
    return created
  }

  #track<T>(work: Promise<T>): Promise<T> {
    this.#inFlight.add(work)
    const forget = () => this.#inFlight.delete(work)
    work.then(forget, forget)
    return work
  }

  async #tick(run: string, previous: RunState): Promise<RunState> {
    const record = this.#deps.registry.get(run)
    if (record === undefined || record.stopped === true) return { next: previous.next, gates: [], finished: previous.finished }
    const { sessions } = this.#deps
    const endedBefore = new Set(this.keyedChildren(record).flatMap((child) => (hasEnded(child, sessions.events(child.id)) ? [child.id] : [])))
    let next: NextStep
    try {
      next = await this.#deps.upstream.next(record.upstream, record.dir)
    } catch (error) {
      return { gates: [problem('next', error instanceof Error ? error.message : String(error))], finished: false }
    }
    const gates: PaperGate[] = []
    const work: Work[] = []
    switch (next.step) {
      case 'done':
        if (next.budget !== undefined) gates.push({ kind: 'budget', id: 'budget', reason: next.reason, budget: next.budget })
        return { next, gates, finished: gates.length === 0 }
      case 'ask_authors':
        gates.push({ kind: 'new-data', id: `new-data-${String(next.pass)}-${String(next.round)}`, pass: next.pass, round: next.round, taskIds: [...next.tasks], plan: next.plan })
        break
      case 'invalid':
        if (next.kind === 'inputs') gates.push({ kind: 'input-changed', id: 'input-changed', files: [...(next.files ?? [])], error: next.error })
        else if (next.kind === 'artifact' && next.session !== undefined) work.push({ key: retryKey(next.session.key, next.error), session: next.session })
        else gates.push(problem('invalid', next.error))
        break
      case 'run':
        for (const session of next.sessions) work.push({ key: session.key, session })
    }
    for (const item of work) {
      if (this.#disposed) break
      const gate = await this.#ensure(record, item, endedBefore)
      if (gate) gates.push(gate)
    }
    return { next, gates, finished: false }
  }

  // Watches the session that runs this step, or starts one; never two that work at once, and at most the allowed attempts.
  async #ensure(record: RunRecord, work: Work, endedBefore: ReadonlySet<string>): Promise<PaperGate | undefined> {
    const { sessions, comms } = this.#deps
    const children = this.keyedChildren(record).filter((child) => keyOf(child) === work.key)
    const working = children.find((child) => !hasEnded(child, sessions.events(child.id)))
    if (working) {
      this.#watch(record.id, working.id)
      return undefined
    }
    // A session of this step (or of its rerun) ended after `next` read the files, so this answer may predate its artifact: ask `next` again.
    const step = stepOfKey(work.key)
    if (this.keyedChildren(record).some((child) => stepOfKey(keyOf(child) ?? '') === step && !endedBefore.has(child.id) && hasEnded(child, sessions.events(child.id)))) {
      void this.kick(record.id)
      return undefined
    }
    if (children.length >= ATTEMPTS_BEFORE_STALLED + (record.retries?.[work.key] ?? 0)) {
      return { kind: 'stalled', id: `stalled:${work.key}`, step: work.key, sessions: children.map((child) => child.id) }
    }
    const { role, stage, round, task } = work.session
    const outcome = await comms.askAgent(record.session, { agent: this.#agentOf(role), prompt: `${keyLine(work.key, work.session.side)}\n${work.session.prompt}`, cwd: record.dir })
    if (!outcome.ok) return problem(`start:${work.key}`, `the ${role} session for ${work.key} did not start: ${outcome.text}`)
    sessions.rename(outcome.value.id, `${roleTitle(role)}, ${stage} round ${String(round)}${task === undefined ? '' : ` task ${task}`}`)
    this.#watch(record.id, outcome.value.id)
    return undefined
  }

  // A role neither the settings nor `describe` named runs on the run agent; it is logged once per driver.
  #agentOf(role: PaperRoleId): AgentId {
    const { roles, runAgent } = this.#deps.settings()
    const agent = roles[role]
    if (agent !== undefined) return agent
    if (!this.#unknownRoles.has(role)) this.#deps.onProblem?.(`paper-pipeline: next asked for the role ${role}, which no setting names; it runs on ${runAgent}`)
    this.#unknownRoles.add(role)
    return runAgent
  }

  #watch(run: string, child: string): void {
    if (this.#watched.has(child) || this.#disposed) return
    const { sessions } = this.#deps
    const check = () => {
      const session = sessions.get(child)
      if (session !== undefined && !hasEnded(session, sessions.events(child))) return
      this.#unwatch(child)
      void this.kick(run)
    }
    this.#watched.set(child, { run, stop: sessions.subscribe(child, check) })
    check()
  }

  #unwatch(child: string): void {
    this.#watched.get(child)?.stop()
    this.#watched.delete(child)
  }
}
