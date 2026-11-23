import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { SessionService } from '@mishu/acp-runtime'
import type { CommsState } from '@mishu/agent-comms'
import type { PaperGate, PaperRoleId, PaperSettings, SessionView, TranscriptEvent, TurnOutcome } from '@mishu/protocol'
import { invalidOwner, ROLE_STEPS, ROLES } from './stages.ts'
import type { RunRecord, RunRegistry } from './runs.ts'
import type { NextStep, Upstream } from './upstream.ts'

export const ATTEMPTS_BEFORE_STALLED = 2

const KEY_LINE = /^Paper run step (\S+)$/

export interface StepKey {
  readonly run: string
  readonly pass: number
  readonly step: string
  readonly round?: number
  readonly task?: string
}

// A role session carries its step key on the first line of its task, so a restart finds it again (Argo's pod-per-node-id check).
export function formatKey(key: StepKey): string {
  return [key.run, String(key.pass), key.step, key.round === undefined ? '-' : String(key.round), key.task ?? '-'].join('/')
}

export function parseKey(text: string): StepKey | undefined {
  const [run, pass, step, round, task] = text.split('/')
  if (run === undefined || pass === undefined || step === undefined || round === undefined || task === undefined) return undefined
  return { run, pass: Number(pass), step, ...(round === '-' ? {} : { round: Number(round) }), ...(task === '-' ? {} : { task }) }
}

export const keyLine = (key: string): string => `Paper run step ${key}`

export function keyOf(session: Pick<SessionView, 'delegation'>): string | undefined {
  const first = session.delegation?.prompt.split('\n', 1)[0] ?? ''
  return KEY_LINE.exec(first)?.[1]
}

// An invalid artifact goes back to the role that wrote it, under its own step name: `<step>~<hash of the error>`.
export const baseStep = (step: string): string => step.split('~', 1)[0] ?? step

export function roleOfStep(step: string): PaperRoleId | undefined {
  return ROLE_STEPS[baseStep(step)]?.role
}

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
  readonly step: string
  readonly round?: number | undefined
  readonly task?: string | undefined
  readonly cutoff?: string | undefined
  readonly reviewerNotes?: string | undefined
  readonly error?: string | undefined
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

async function enhancedRounds(dir: string): Promise<number[]> {
  const rounds = await readdir(join(dir, 'rounds')).catch((): string[] => [])
  const found: number[] = []
  for (const name of rounds) {
    if (!/^\d+$/.test(name)) continue
    const files = await readdir(join(dir, 'rounds', name)).catch((): string[] => [])
    if (files.includes('changes.md')) found.push(Number(name))
  }
  return found
}

const problem = (id: string, message: string): PaperGate => ({ kind: 'problem', id, message })

export class Driver {
  readonly #deps: DriverDeps
  readonly #previous: Driver | undefined
  readonly #tickers = new Map<string, Ticker>()
  readonly #watched = new Map<string, { readonly run: string; readonly stop: () => void }>()
  readonly #inFlight = new Set<Promise<unknown>>()
  #stopRemoved: () => void = () => undefined
  #disposed = false

  constructor(deps: DriverDeps, previous?: Driver) {
    this.#deps = deps
    this.#previous = previous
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
        await this.#previous?.settled()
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
    await Promise.resolve()
    try {
      while (this.#takeAgain(ticker)) {
        ticker.state = await this.#tick(run, ticker.state)
        if (!this.#disposed) this.#deps.onChange()
      }
    } catch (error) {
      this.#deps.onProblem?.(`paper run ${run}: ${error instanceof Error ? error.message : String(error)}`)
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
    let next: NextStep
    try {
      next = await this.#deps.upstream.next(record.upstream, record.dir)
    } catch (error) {
      return { gates: [problem('next', error instanceof Error ? error.message : String(error))], finished: false }
    }
    const gates: PaperGate[] = []
    const work: Work[] = []
    const keyFor = (step: string, round?: number, task?: string) => formatKey({ run, pass: next.pass, step, ...(round === undefined ? {} : { round }), ...(task === undefined ? {} : { task }) })
    switch (next.kind) {
      case 'done':
        if (/budget/i.test(next.reason)) gates.push({ kind: 'budget', id: 'budget', reason: next.reason })
        return { next, gates, finished: gates.length === 0 }
      case 'ask-authors':
        gates.push({ kind: 'new-data', id: `new-data-${String(next.round)}`, round: next.round, taskIds: [...next.tasks] })
        break
      case 'invalid': {
        const owner = invalidOwner(next.error, await enhancedRounds(record.dir))
        if (owner.kind === 'inputs') gates.push({ kind: 'input-changed', id: 'input-changed', files: [...owner.files], error: next.error })
        else if (owner.kind === 'none') gates.push(problem('invalid', next.error))
        else {
          const step = `${owner.step}~${createHash('sha256').update(next.error).digest('hex').slice(0, 8)}`
          work.push({ key: keyFor(step, owner.round), step, round: owner.round, error: next.error })
        }
        break
      }
      case 'role':
        if (ROLE_STEPS[next.step] === undefined) {
          gates.push(problem('unknown-step', `next returned the step "${next.step}", which has no role in Mishu's step table`))
          break
        }
        for (const task of next.tasks ?? [undefined]) {
          work.push({ key: keyFor(next.step, next.round, task), step: next.step, round: next.round, task, cutoff: next.cutoff, reviewerNotes: next.reviewerNotes })
        }
    }
    for (const item of work) {
      if (this.#disposed) break
      const gate = await this.#ensure(record, item)
      if (gate) gates.push(gate)
    }
    return { next, gates, finished: false }
  }

  // Watches the session that runs this step, or starts one; never two that work at once, and at most the allowed attempts.
  async #ensure(record: RunRecord, work: Work): Promise<PaperGate | undefined> {
    const { sessions, comms, settings } = this.#deps
    const children = this.keyedChildren(record).filter((child) => keyOf(child) === work.key)
    const working = children.find((child) => !hasEnded(child, sessions.events(child.id)))
    if (working) {
      this.#watch(record.id, working.id)
      return undefined
    }
    if (children.length >= ATTEMPTS_BEFORE_STALLED + (record.retries?.[work.key] ?? 0)) {
      return { kind: 'stalled', id: `stalled:${work.key}`, step: work.key, sessions: children.map((child) => child.id) }
    }
    const roleStep = ROLE_STEPS[baseStep(work.step)]
    if (roleStep === undefined) return problem(`unknown-step:${work.key}`, `no role runs the step ${work.step}`)
    const line = roleStep.line({ upstream: record.upstream, dir: record.dir, round: work.round, task: work.task, cutoff: work.cutoff, reviewerNotes: work.reviewerNotes })
    const prompt = [keyLine(work.key), line, ...(work.error === undefined ? [] : ['', 'The artifact from the last attempt failed its check. Fix what the check names:', work.error])].join('\n')
    const outcome = await comms.askAgent(record.session, { agent: settings().roles[roleStep.role], prompt, cwd: record.dir })
    if (!outcome.ok) return problem(`start:${work.key}`, `the ${roleStep.role} session for ${work.key} did not start: ${outcome.text}`)
    const stage = ROLES[roleStep.role].stage
    sessions.rename(outcome.value.id, `${roleTitle(roleStep.role)}, ${stage}${work.round === undefined ? '' : ` round ${String(work.round)}`}${work.task === undefined ? '' : ` task ${work.task}`}`)
    this.#watch(record.id, outcome.value.id)
    return undefined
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
