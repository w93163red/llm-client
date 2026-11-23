import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, it } from 'vitest'
import type { PaperGate, PaperPassCause, PaperRun } from '@mishu/protocol'
import { keyOf } from '../../../../plugins/paper-pipeline/src/index.ts'
import { CONTRACT } from '../../../../plugins/paper-pipeline/src/upstream.ts'
import type { NextStep, UpstreamSession } from '../../../../plugins/paper-pipeline/src/upstream.ts'
import { FakeUpstream } from '../../../../plugins/paper-pipeline/test/fake-upstream.ts'
import type { Scenario } from '../../../../plugins/paper-pipeline/test/harness/role.ts'
import { boot, newWorld, paperOf, release, removeWorld, shutDown, startRun } from '../../../../plugins/paper-pipeline/test/helpers.ts'
import type { Runtime, World } from '../../../../plugins/paper-pipeline/test/helpers.ts'

const numRuns = Number(process.env['MISHU_FORMAL_RUNS'] ?? '16')
const seed = process.env['MISHU_FORMAL_SEED'] === undefined ? undefined : Number(process.env['MISHU_FORMAL_SEED'])
const SETTLE_MS = Number(process.env['MISHU_FORMAL_SETTLE_MS'] ?? '20000')
// The promise says two ended attempts, whatever constant the driver keeps them in.
const ATTEMPTS = 2
const MAX_ANSWERS = 16

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const DRAFT = 'p0/draft/r0/drafter'
const REVIEW0 = 'p0/review/r0/reviewer'
const REVIEW1 = 'p0/review/r1/reviewer'
const CODER_1 = 'p0/review/r0/rebuttal-coder/t1'
const CODER_2 = 'p0/review/r0/rebuttal-coder/t2'
const ENHANCE = 'p0/review/r0/enhancer'
const REFINE = 'p1/draft/r0/drafter'
const HOLDABLE = [DRAFT, REVIEW0, CODER_1, CODER_2, REFINE] as const
const SKIPPABLE = [...HOLDABLE, REVIEW1, ENHANCE] as const

// The unit tests' upstream stops at the review of pass 0. After it accepts, this one starts a second pass, as an
// ablation-refine back edge does: a new pass has new step keys, and the run is done only after them.
class BackEdgeUpstream extends FakeUpstream {
  nextMs = 0

  // The python `next` reads the files while it runs and answers a little later.
  override async next(upstream: string, dir: string): Promise<NextStep> {
    const step = await super.next(upstream, dir)
    const artifact = join(dir, 'pass-1', '07-paper', 'paper', 'main.pdf')
    const refined = existsSync(artifact)
    await sleep(this.nextMs)
    if (step.step !== 'done' || step.reason !== 'accepted') return step
    const passes: PaperPassCause[] = ['start', 'ablation-refine']
    if (refined) return { ...step, passes }
    const session: UpstreamSession = {
      key: REFINE,
      pass: 1,
      stage: 'draft',
      section: '3.5',
      round: 0,
      role: 'drafter',
      side: 'candidate',
      artifact,
      inputs: [],
      prompt: `Run directory: ${dir}. Round: 0. Write ${artifact} last.`,
    }
    return { contract: CONTRACT, passes, step: 'run', sessions: [session] }
  }
}

type Command =
  | { readonly op: 'kick'; readonly times: number }
  | { readonly op: 'restart'; readonly kill: boolean }
  | { readonly op: 'toggle'; readonly kickFirst: boolean }
  | { readonly op: 'release'; readonly which: number }
  | { readonly op: 'answer' }
  | { readonly op: 'wait'; readonly ms: number }

interface Case {
  readonly skip: Readonly<Record<string, number>>
  readonly broken: Readonly<Record<string, number>>
  readonly held: readonly string[]
  readonly newData: boolean
  readonly askMs: number
  readonly nextMs: number
  readonly script: readonly Command[]
}

const caseOf: fc.Arbitrary<Case> = fc.record({
  skip: fc.dictionary(fc.constantFrom(...SKIPPABLE), fc.integer({ min: 1, max: 3 }), { maxKeys: 3 }),
  broken: fc.dictionary(fc.constantFrom(REVIEW0, REVIEW1), fc.constant(1), { maxKeys: 2 }),
  held: fc.subarray([...HOLDABLE], { maxLength: 3 }),
  newData: fc.boolean(),
  askMs: fc.constantFrom(0, 0, 25, 70),
  nextMs: fc.constantFrom(0, 0, 30, 90),
  script: fc.array(
    fc.oneof(
      { arbitrary: fc.record({ op: fc.constant('kick' as const), times: fc.integer({ min: 1, max: 4 }) }), weight: 4 },
      { arbitrary: fc.record({ op: fc.constant('restart' as const), kill: fc.boolean() }), weight: 3 },
      { arbitrary: fc.record({ op: fc.constant('toggle' as const), kickFirst: fc.boolean() }), weight: 3 },
      { arbitrary: fc.record({ op: fc.constant('release' as const), which: fc.nat(2) }), weight: 2 },
      { arbitrary: fc.record({ op: fc.constant('answer' as const) }), weight: 2 },
      { arbitrary: fc.record({ op: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 90 }) }), weight: 3 },
    ),
    { minLength: 2, maxLength: 9 },
  ),
})

const holdName = (key: string) => `go-${key.replaceAll('/', '_')}`

interface Attempt {
  readonly key: string
  readonly createdAt: string
  readonly endedAt: string | undefined
}

// A session ended its task when agent comms stamped its delegation or its first turn went idle; the earlier of the two times counts.
function attemptsOf(runtime: Runtime, run: PaperRun): Attempt[] {
  return runtime.sessions
    .list()
    .filter((s) => s.parent === run.session)
    .flatMap((s) => {
      const key = keyOf(s)
      if (key === undefined) return []
      const events = runtime.sessions.events(s.id)
      const task = events.find((e) => e.kind === 'user')
      const idle = task === undefined ? undefined : events.find((e) => e.seq > task.seq && e.kind === 'status' && e.status.state === 'idle')
      const ends = [s.delegation?.endedAt, idle?.ts].filter((t): t is string => t !== undefined).sort()
      return [{ key, createdAt: s.createdAt, endedAt: ends[0] }]
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

const byKey = (attempts: readonly Attempt[]) => Map.groupBy(attempts, (a) => a.key)

async function retriesOf(runtime: Runtime, run: PaperRun): Promise<Readonly<Record<string, number>>> {
  const file = JSON.parse(await readFile(join(runtime.dataDir, 'paper-pipeline', 'runs.json'), 'utf8')) as { runs: { id: string; retries?: Record<string, number> }[] }
  return file.runs.find((r) => r.id === run.id)?.retries ?? {}
}

async function checkPromises(runtime: Runtime, run: PaperRun): Promise<void> {
  const retries = await retriesOf(runtime, run)
  for (const [key, attempts] of byKey(attemptsOf(runtime, run))) {
    expect(attempts.length, `AttemptsBounded: step ${key} has ${String(attempts.length)} sessions, at most ${String(ATTEMPTS + (retries[key] ?? 0))} allowed`).toBeLessThanOrEqual(ATTEMPTS + (retries[key] ?? 0))
    attempts.forEach((attempt, i) => {
      const next = attempts[i + 1]
      if (next === undefined) return
      expect(attempt.endedAt, `OneWorkingPerKey: step ${key} got a new session while an earlier one was still working`).toBeDefined()
      expect(attempt.endedAt?.localeCompare(next.createdAt) ?? 1, `OneWorkingPerKey: step ${key} got a new session at ${next.createdAt}, before the earlier one ended at ${attempt.endedAt ?? ''}`).toBeLessThanOrEqual(0)
    })
  }
}

function gateAnswer(gate: PaperGate) {
  switch (gate.kind) {
    case 'stalled':
      return { kind: 'stalled' as const }
    case 'new-data':
      return { kind: 'new-data' as const, responses: Object.fromEntries(gate.taskIds.map((task) => [task, `answer for ${task}`])) }
    case 'problem':
      return { kind: 'problem' as const }
    case 'input-changed':
      return { kind: 'input-changed' as const, reason: 'rerun' }
    case 'budget':
      return { kind: 'budget' as const, by: 1, reason: 'one more round' }
  }
}

const answerOne = async (runtime: Runtime, run: PaperRun): Promise<boolean> => {
  const gate = paperOf(runtime).get(run.id).gates[0]
  if (gate === undefined) return false
  return paperOf(runtime)
    .answer(run.id, gate.id, gateAnswer(gate))
    .then(
      () => true,
      () => false,
    )
}

interface Asks {
  inFlight: number
}

// askAgent takes as long as starting a real agent does. Counts the calls that have not returned.
function slowAsk(runtime: Runtime, ms: number): Asks {
  const asks: Asks = { inFlight: 0 }
  if (ms === 0) return asks
  const real = runtime.comms.askAgent.bind(runtime.comms)
  runtime.comms.askAgent = async (...args) => {
    asks.inFlight += 1
    try {
      await sleep(ms)
      return await real(...args)
    } finally {
      asks.inFlight -= 1
    }
  }
  return asks
}

// A SIGKILL leaves no turn end in the transcript of a session it cut. A plain shutDown lets the runtime write one.
async function dropTurnEnds(world: World): Promise<void> {
  const dir = join(world.dir, 'data', 'sessions')
  for (const name of (await readdir(dir)).filter((entry) => entry.endsWith('.events.jsonl'))) {
    const path = join(dir, name)
    const lines = (await readFile(path, 'utf8')).split('\n').filter((line) => line !== '')
    const cutByShutdown = /"stopReason":"failed"/.test(lines.at(-1) ?? '') && /closed its connection/.test(lines.at(-2) ?? '')
    if (cutByShutdown) await writeFile(path, `${lines.slice(0, -2).join('\n')}\n`)
  }
}

// The run is finished, or waits on a gate, within SETTLE_MS of the last thing that happened to it.
async function untilFinishedOrGated(runtime: Runtime, run: PaperRun): Promise<PaperRun> {
  const deadline = Date.now() + SETTLE_MS
  for (;;) {
    const view = paperOf(runtime).get(run.id)
    if (view.status === 'finished' || view.status === 'waiting') return view
    if (Date.now() > deadline) throw new Error(`EveryRunSettles: the run neither finished nor opened a gate; status ${view.status}, step ${JSON.stringify(view.step)}, sessions ${JSON.stringify(attemptsOf(runtime, run))}`)
    await sleep(15)
  }
}

async function play(c: Case, world: World & { readonly upstream: BackEdgeUpstream }): Promise<void> {
  world.upstream.nextMs = c.nextMs
  let runtime = await boot(world)
  let asks = slowAsk(runtime, c.askMs)
  try {
    const run = await startRun(runtime)
    for (const command of c.script) {
      if (command.op === 'kick') await Promise.all(Array.from({ length: command.times }, () => paperOf(runtime).driver.kick(run.id)))
      if (command.op === 'wait') await sleep(command.ms)
      if (command.op === 'release' && c.held.length > 0) await release(world, holdName(c.held[command.which % c.held.length] ?? ''))
      if (command.op === 'answer') await answerOne(runtime, run)
      if (command.op === 'toggle') {
        if (command.kickFirst) {
          void paperOf(runtime).driver.kick(run.id)
          const deadline = Date.now() + 400
          while (c.askMs > 0 && asks.inFlight === 0 && Date.now() < deadline) await sleep(5)
        }
        await runtime.host.disable('paper-pipeline')
        await runtime.host.enable('paper-pipeline')
      }
      if (command.op === 'restart') {
        await shutDown(runtime)
        if (command.kill) await dropTurnEnds(world)
        runtime = await boot(world)
        asks = slowAsk(runtime, c.askMs)
      }
      await checkPromises(runtime, run)
    }
    for (const key of c.held) await release(world, holdName(key))
    let view = await untilFinishedOrGated(runtime, run)
    for (let answers = 0; view.status !== 'finished'; answers++) {
      expect(answers, 'EveryRunSettles: the run kept opening gates').toBeLessThan(MAX_ANSWERS)
      const retries = await retriesOf(runtime, run)
      const attempts = byKey(attemptsOf(runtime, run))
      for (const gate of view.gates) {
        if (gate.kind !== 'stalled') continue
        const sessions = attempts.get(gate.step) ?? []
        expect(sessions.length, `StalledAtTheBound: ${gate.id} opened with ${String(sessions.length)} sessions, the second ended attempt plus ${String(retries[gate.step] ?? 0)} retries`).toBe(ATTEMPTS + (retries[gate.step] ?? 0))
        expect(sessions.every((s) => s.endedAt !== undefined), `StalledAtTheBound: ${gate.id} opened with a session still working`).toBe(true)
        expect(gate.sessions.length).toBe(sessions.length)
      }
      await answerOne(runtime, run)
      view = await untilFinishedOrGated(runtime, run)
    }
    await checkPromises(runtime, run)
    expect(view.passes.map((p) => p.cause), 'the back edge ran as a second pass').toEqual(['start', 'ablation-refine'])
  } finally {
    await shutDown(runtime)
  }
}

const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await removeWorld(world)
})

async function worldOf(c: Case): Promise<World & { readonly upstream: BackEdgeUpstream }> {
  const scenario = (dir: string): Scenario => ({
    skip: c.skip,
    broken: c.broken,
    hold: Object.fromEntries(c.held.map((key) => [key, join(dir, holdName(key))])),
    tasks: [{ id: 't1', kind: 'existing_data' }, { id: 't2', kind: 'existing_data' }, ...(c.newData ? [{ id: 'n1', kind: 'new_data' as const }] : [])],
  })
  const created = await newWorld(scenario)
  const world: World & { readonly upstream: BackEdgeUpstream } = { ...created, upstream: new BackEdgeUpstream() }
  worlds.push(world)
  return world
}

// Each script once caught a break of the driver that the random scripts missed in a short run. The comments name the break.
const NONE = { skip: {}, broken: {}, newData: false } as const

const REGRESSIONS: Case[] = [
  // a session cut by a restart is an attempt, also when the restart left no turn end behind
  { ...NONE, held: [DRAFT], askMs: 0, nextMs: 0, script: [{ op: 'wait', ms: 60 }, { op: 'restart', kill: true }, { op: 'wait', ms: 60 }, { op: 'restart', kill: true }, { op: 'wait', ms: 60 }, { op: 'restart', kill: true }, { op: 'answer' }] },
  // the plugin is disabled and enabled while the disabled driver still awaits askAgent
  { ...NONE, held: [REVIEW0], askMs: 70, nextMs: 0, script: [{ op: 'toggle', kickFirst: true }, { op: 'toggle', kickFirst: true }] },
  // kicks arrive while the first of them still awaits askAgent
  { ...NONE, held: [REVIEW0], askMs: 70, nextMs: 0, script: [{ op: 'wait', ms: 30 }, { op: 'kick', times: 4 }, { op: 'wait', ms: 30 }, { op: 'kick', times: 4 }, { op: 'wait', ms: 30 }, { op: 'kick', times: 4 }] },
  // parallel code tasks, an answer and a restart
  { skip: { [DRAFT]: 2 }, broken: { [REVIEW0]: 1 }, held: [CODER_1, CODER_2], newData: true, askMs: 70, nextMs: 90, script: [{ op: 'kick', times: 3 }, { op: 'restart', kill: false }, { op: 'release', which: 0 }, { op: 'answer' }] },
]

it('no step has two working sessions, none more than two plus its retries, a cut session counts once, and every run reaches done or a gate, across kicks, restarts, disable and enable, skipped and broken attempts and gate answers', async () => {
  await fc.assert(
    fc.asyncProperty(caseOf, async (c) => {
      await play(c, await worldOf(c))
    }),
    { numRuns, examples: REGRESSIONS.map((c) => [c]), endOnFailure: process.env['MISHU_FORMAL_NO_SHRINK'] !== undefined, ...(seed === undefined ? {} : { seed }) },
  )
}, 900_000)
