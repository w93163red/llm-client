import { spawnSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PaperRun } from '@mishu/protocol'
import { keyOf } from '../src/index.ts'
import { boot, holdFile, ROLE_HOOK, keysOf, newWorld, paperOf, release, removeWorld, shutDown, startRun, waitFor } from './helpers.ts'
import type { Runtime, World } from './helpers.ts'

const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

async function world(scenario?: Parameters<typeof newWorld>[0]): Promise<World> {
  const created = await newWorld(scenario)
  worlds.push(created)
  return created
}

async function up(w: World): Promise<Runtime> {
  const runtime = await boot(w)
  running.push(runtime)
  return runtime
}

async function down(runtime: Runtime): Promise<void> {
  running.splice(running.indexOf(runtime), 1)
  await shutDown(runtime)
}

const view = (runtime: Runtime, id: string) => () => paperOf(runtime).get(id)
const untilStatus = (runtime: Runtime, run: PaperRun, status: PaperRun['status']) => waitFor(view(runtime, run.id), (r) => r.status === status, `run ${run.id} to be ${status}`)
const untilGate = (runtime: Runtime, run: PaperRun, kind: string) => waitFor(view(runtime, run.id), (r) => r.gates.some((g) => g.kind === kind), `a ${kind} gate on ${run.id}`)
const untilWorking = (runtime: Runtime, run: PaperRun, key: string) =>
  waitFor(view(runtime, run.id), (r) => r.passes.some((p) => p.stages.some((s) => s.rounds.some((k) => k.sessions.some((x) => x.key === key && x.state === 'working')))), `${key} to be working`)

const HAPPY_KEYS = ['p0/draft/r0/drafter', 'p0/review/r0/reviewer', 'p0/review/r0/rebuttal-planner', 'p0/review/r0/rebuttal-coder/t1', 'p0/review/r0/enhancer', 'p0/review/r1/reviewer']

describe('paper run driver', () => {
  it('runs every step in its own assigned child of the run session, in order, until next says done', async () => {
    const runtime = await up(await world())
    const run = await startRun(runtime)

    const finished = await untilStatus(runtime, run, 'finished')

    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
    const children = runtime.sessions.list().filter((s) => s.parent === run.session)
    expect(children.map((c) => c.delegation?.via)).toEqual(HAPPY_KEYS.map(() => 'assign'))
    expect(new Set(children.map((c) => c.cwd))).toEqual(new Set([run.dir]))
    expect(children.map((c) => c.title).sort()).toEqual(['Drafter, draft round 0', 'Enhancer, review round 0', 'Rebuttal coder, review round 0 task t1', 'Rebuttal planner, review round 0', 'Reviewer, review round 0', 'Reviewer, review round 1'])
    expect(finished.step).toMatchObject({ step: 'done', reason: 'accepted', export: { pass: 0, paper: 'pass-0/07-paper/paper/main.pdf' } })
    expect(finished.passes.map((p) => [p.n, p.cause, p.stages.map((s) => `${s.group ?? '-'} ${s.stage} ${s.rounds.map((k) => `${String(k.k)}:${String(k.score)}:${k.sessions.map((x) => `${x.role}/${x.side}`).join('+')}`).join(' ')}`)])).toEqual([
      [0, 'start', ['3.5 draft 0:undefined:drafter/candidate', '3.5 review 0:5:reviewer/critic+rebuttal-planner/refine+rebuttal-coder/refine+enhancer/refine 1:8:reviewer/critic']],
    ])
    const target = await readdir(join(run.dir, 'target'))
    expect(await readFile(join(run.dir, 'target', target[0] ?? ''), 'utf8')).toBe('%PDF-1.4 target paper\n')
    const results = runtime.comms.messages(run.session).filter((m) => m.kind === 'result')
    expect(results.map((m) => m.text)).toContain('attempt 1 of p0/review/r1/reviewer wrote rounds/1/review.json')
  })

  it('passes the prompt next gives a session as its task, under a first line with the session key', async () => {
    const runtime = await up(await world())
    const run = await startRun(runtime)
    await untilStatus(runtime, run, 'finished')

    const coder = runtime.sessions.list().find((s) => s.parent === run.session && s.delegation?.prompt.includes('/rebuttal-coder/t1') === true)
    const upstream = paperOf(runtime).settings().upstream
    const artifact = join(run.dir, 'pass-0', '07-paper', 'rounds', '0', 'results', 't1.md')
    expect(coder?.delegation?.prompt).toBe(
      `Paper run step p0/review/r0/rebuttal-coder/t1 (refine)\nRead ${upstream}/skills/research-pipeline/roles/rebuttal-coder.md in full and follow it. Run directory: ${run.dir}. Round: 0. Task: t1. Write ${artifact} last.`,
    )
  })

  it('opens a new-data gate on ask_authors and goes on once the answer is written to author_responses', async () => {
    const runtime = await up(await world(() => ({ tasks: [{ id: 'n1', kind: 'new_data' }, { id: 't1', kind: 'existing_data' }] })))
    const run = await startRun(runtime)

    const waiting = await untilGate(runtime, run, 'new-data')
    expect(waiting.status).toBe('waiting')
    const rnd = join(run.dir, 'pass-0', '07-paper', 'rounds', '0')
    expect(waiting.gates).toEqual([{ kind: 'new-data', id: 'new-data-0-0', pass: 0, round: 0, taskIds: ['n1'], plan: join(rnd, 'tasks.json') }])
    await expect(paperOf(runtime).answer(run.id, 'new-data-0-0', { kind: 'new-data', responses: { x9: 'no' } })).rejects.toThrow('asks about n1, not x9')

    await paperOf(runtime).answer(run.id, 'new-data-0-0', { kind: 'new-data', responses: { n1: 'We ran it on the full set; see table 3.' } })

    await untilStatus(runtime, run, 'finished')
    expect(await readFile(join(rnd, 'author_responses', 'n1.md'), 'utf8')).toBe('We ran it on the full set; see table 3.\n')
  })

  it('marks the run session as waiting for the user, with the gate kind, until the gate is answered', async () => {
    const runtime = await up(await world(() => ({ tasks: [{ id: 'n1', kind: 'new_data' }] })))
    const run = await startRun(runtime)
    const waitingOf = () => runtime.sessions.get(run.session)?.waitingFor
    expect(waitingOf()).toBeUndefined()

    await untilGate(runtime, run, 'new-data')
    expect(waitingOf()).toBe('new data')

    await paperOf(runtime).answer(run.id, 'new-data-0-0', { kind: 'new-data', responses: { n1: 'see table 3' } })
    expect(waitingOf()).toBeUndefined()
    await untilStatus(runtime, run, 'finished')
    expect(waitingOf()).toBeUndefined()
  })

  it('counts the open gates on the rail entry, and drops the count when the gate is answered', async () => {
    const runtime = await up(await world(() => ({ tasks: [{ id: 'n1', kind: 'new_data' }] })))
    const badge = () => runtime.host.slots.list('rail.entry').find((e) => e.plugin === 'paper-pipeline')?.payload['badge']
    const run = await startRun(runtime)

    await untilGate(runtime, run, 'new-data')
    await waitFor(badge, (value) => value !== undefined, 'the badge')
    expect(badge()).toEqual({ kind: 'count', value: 1 })

    await paperOf(runtime).answer(run.id, 'new-data-0-0', { kind: 'new-data', responses: { n1: 'see table 3' } })
    await waitFor(badge, (value) => value === undefined, 'the badge to go')
  })

  it('names every kind of gate the run waits on', async () => {
    const runtime = await up(await world(() => ({ skip: { 'p0/review/r1/reviewer': 3 } })))
    const run = await startRun(runtime)

    await untilGate(runtime, run, 'stalled')

    expect(runtime.sessions.get(run.session)?.waitingFor).toBe('stalled')
  })

  it('clears the mark when the run is stopped while it waits', async () => {
    const runtime = await up(await world(() => ({ tasks: [{ id: 'n1', kind: 'new_data' }] })))
    const run = await startRun(runtime)
    await untilGate(runtime, run, 'new-data')

    await paperOf(runtime).stop(run.id)

    expect(runtime.sessions.get(run.session)?.waitingFor).toBeUndefined()
  })

  it('derives the mark again after a server restart, while the run session is closed, and drops it when the plugin is disabled', async () => {
    const w = await world(() => ({ tasks: [{ id: 'n1', kind: 'new_data' }] }))
    const first = await up(w)
    const run = await startRun(first)
    await untilGate(first, run, 'new-data')
    await down(first)

    const second = await up(w)
    await waitFor(() => second.sessions.get(run.session)?.waitingFor, (reason) => reason === 'new data', 'the mark after the restart')
    expect(second.sessions.get(run.session)?.status).toBe('closed')

    await second.host.disable('paper-pipeline')
    expect(second.sessions.get(run.session)?.waitingFor).toBeUndefined()
    await second.host.enable('paper-pipeline')
    await waitFor(() => second.sessions.get(run.session)?.waitingFor, (reason) => reason === 'new data', 'the mark after enable')
  })

  it('opens the stalled gate when two sessions for one step ended without its artifact, and a retry allows one more', async () => {
    const runtime = await up(await world(() => ({ skip: { 'p0/review/r1/reviewer': 3 } })))
    const run = await startRun(runtime)

    const stalled = await untilGate(runtime, run, 'stalled')
    const gate = stalled.gates[0]
    expect(gate?.kind === 'stalled' ? [gate.id, gate.step, gate.sessions.length] : gate).toEqual([`stalled:p0/review/r1/reviewer`, 'p0/review/r1/reviewer', 2])
    expect(keysOf(runtime, run).filter((k) => k === 'p0/review/r1/reviewer')).toHaveLength(2)

    await paperOf(runtime).answer(run.id, `stalled:p0/review/r1/reviewer`, { kind: 'stalled' })
    await untilGate(runtime, run, 'stalled')
    expect(keysOf(runtime, run).filter((k) => k === 'p0/review/r1/reviewer')).toHaveLength(3)

    await paperOf(runtime).answer(run.id, `stalled:p0/review/r1/reviewer`, { kind: 'stalled' })
    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run).filter((k) => k === 'p0/review/r1/reviewer')).toHaveLength(4)
  })

  it('keeps one session on a step whose agent ended its turn to wait for a monitor, and moves on when the artifact appears', { timeout: 30_000 }, async () => {
    const key = 'p0/review/r1/reviewer'
    const w = await world(() => ({ park: { [key]: 1500 } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    const parkedChild = () => runtime.sessions.list().find((s) => s.parent === run.session && keyOf(s) === key)
    await waitFor(() => runtime.sessions.events(parkedChild()?.id ?? '').some((e) => e.kind === 'tool.start' && e.title === 'Monitor'), Boolean, 'the reviewer to park')
    await untilWorking(runtime, run, key)

    const wrote = spawnSync(process.execPath, [ROLE_HOOK], { cwd: run.dir, input: `Paper run step ${key} (critic)`, encoding: 'utf8', env: { ...process.env, MISHU_PAPER_HARNESS: w.scenario, MISHU_PAPER_HARNESS_STATE: join(w.dir, 'harness-state') } })
    expect(wrote.stdout).toBe(`attempt 2 of ${key} wrote rounds/1/review.json\n`)
    await untilStatus(runtime, run, 'finished')

    expect(keysOf(runtime, run).filter((k) => k === key)).toHaveLength(1)
  })

  it('names the error of the failed turns in the stalled gate', async () => {
    const runtime = await up(await world(() => ({ fail: { 'p0/review/r1/reviewer': 2 } })))
    const run = await startRun(runtime)

    const stalled = await untilGate(runtime, run, 'stalled')

    const gate = stalled.gates[0]
    expect(gate?.kind === 'stalled' ? [gate.step, gate.sessions.length, gate.error] : gate).toEqual(['p0/review/r1/reviewer', 2, 'Internal error: Insufficient balance or no resource package. Please recharge.'])
  })

  it('leaves the error out of a stalled gate whose sessions ended without one', async () => {
    const runtime = await up(await world(() => ({ skip: { 'p0/review/r1/reviewer': 2 } })))
    const run = await startRun(runtime)

    const gate = (await untilGate(runtime, run, 'stalled')).gates[0]

    expect(gate?.kind === 'stalled' ? 'error' in gate : gate).toBe(false)
  })

  it('opens the budget gate when done names a spent budget, and extends that budget through the upstream', async () => {
    const w = await world(() => ({ scores: [3, 4, 5, 9] }))
    const runtime = await up(w)
    const run = await startRun(runtime)

    const spent = await untilGate(runtime, run, 'budget')
    expect(spent.gates).toEqual([{ kind: 'budget', id: 'budget', reason: 'budget-spent', budget: 'peer_review_rounds' }])
    await paperOf(runtime).answer(run.id, 'budget', { kind: 'budget', by: 1, reason: 'one more round' })

    const finished = await untilStatus(runtime, run, 'finished')
    expect(w.upstream.calls).toContain(`extend ${run.dir} peer_review_rounds 1 one more round`)
    expect(finished.step).toMatchObject({ step: 'done', reason: 'accepted' })
    expect(finished.passes[0]?.stages.find((s) => s.stage === 'review')?.rounds.map((k) => k.score)).toEqual([3, 4, 5, 9])
  })

  it('starts a fresh session for the session an invalid artifact names, under its own key, with the prompt of next', async () => {
    const runtime = await up(await world(() => ({ broken: { 'p0/review/r0/reviewer': 1 } })))
    const run = await startRun(runtime)

    await untilStatus(runtime, run, 'finished')

    const keys = keysOf(runtime, run)
    const fix = keys.find((k) => k.startsWith('p0/review/r0/reviewer~'))
    expect(keys.slice(0, 3)).toEqual(['p0/draft/r0/drafter', 'p0/review/r0/reviewer', fix])
    expect(fix).toMatch(/^p0\/review\/r0\/reviewer~[0-9a-f]{8}$/)
    const session = runtime.sessions.list().find((s) => s.delegation?.prompt.startsWith(`Paper run step ${fix ?? ''}`) === true)
    expect(session?.delegation?.prompt).toContain(`Fix it:\n${join(run.dir, 'pass-0', '07-paper', 'rounds', '0', 'review.json')}: score must be a number from 1 to 10, got 99`)
  })

  it('opens the input-changed gate and repins through the upstream', async () => {
    const w = await world()
    const runtime = await up(w)
    w.upstream.inputsChanged = ['/work/results.md']
    const run = await startRun(runtime)

    const changed = await untilGate(runtime, run, 'input-changed')
    expect(changed.gates.map((g) => (g.kind === 'input-changed' ? g.files : []))).toEqual([['/work/results.md']])
    await paperOf(runtime).answer(run.id, 'input-changed', { kind: 'input-changed', reason: 'reran the benchmark' })

    await untilStatus(runtime, run, 'finished')
    expect(w.upstream.calls).toContain(`repin ${run.dir} reran the benchmark`)
  })

  it('starts one session per step however often it is kicked', async () => {
    const w = await world((dir) => ({ hold: { 'p0/draft/r0/drafter': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, 'p0/draft/r0/drafter')

    await Promise.all(Array.from({ length: 8 }, () => paperOf(runtime).driver.kick(run.id)))

    expect(keysOf(runtime, run)).toEqual(['p0/draft/r0/drafter'])
    await release(w, 'go')
    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })

  it('counts a session cut by a restart as one attempt and starts the step once more after the restart', async () => {
    const w = await world((dir) => ({ hold: { 'p0/review/r0/reviewer': holdFile({ dir } as World, 'go') } }))
    const first = await up(w)
    const run = await startRun(first)
    await untilWorking(first, run, 'p0/review/r0/reviewer')
    await down(first)

    const second = await up(w)
    await untilWorking(second, run, 'p0/review/r0/reviewer')
    expect(keysOf(second, run)).toEqual(['p0/draft/r0/drafter', 'p0/review/r0/reviewer', 'p0/review/r0/reviewer'])
    expect(paperOf(second).get(run.id).passes[0]?.stages[1]?.rounds[0]?.sessions.map((s) => s.state)).toEqual(['cut', 'working'])

    await release(w, 'go')
    await untilStatus(second, run, 'finished')
    expect(keysOf(second, run).filter((k) => k === 'p0/review/r0/reviewer')).toHaveLength(2)
  })

  it('opens the stalled gate when the second session of a step is also cut by a restart', async () => {
    const w = await world((dir) => ({ hold: { 'p0/draft/r0/drafter': join(dir, 'never') } }))
    let runtime = await up(w)
    const run = await startRun(runtime)
    for (let restart = 0; restart < 2; restart++) {
      await untilWorking(runtime, run, 'p0/draft/r0/drafter')
      await down(runtime)
      runtime = await up(w)
    }

    const stalled = await untilGate(runtime, run, 'stalled')
    expect(stalled.gates.map((g) => g.kind)).toEqual(['stalled'])
    expect(keysOf(runtime, run)).toEqual(['p0/draft/r0/drafter', 'p0/draft/r0/drafter'])
  })

  it('keeps watching a working step across disable and enable, without starting it again', async () => {
    const w = await world((dir) => ({ hold: { 'p0/review/r0/reviewer': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, 'p0/review/r0/reviewer')

    await runtime.host.disable('paper-pipeline')
    expect(paperOf.bind(null, runtime)).toThrow('paper-pipeline is not running')
    await runtime.host.enable('paper-pipeline')
    await untilWorking(runtime, run, 'p0/review/r0/reviewer')
    expect(keysOf(runtime, run)).toEqual(['p0/draft/r0/drafter', 'p0/review/r0/reviewer'])

    await release(w, 'go')
    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })

  it('moves on after enable when a step ended while the plugin was off', async () => {
    const w = await world((dir) => ({ hold: { 'p0/review/r0/reviewer': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, 'p0/review/r0/reviewer')

    await runtime.host.disable('paper-pipeline')
    await release(w, 'go')
    const reviewer = runtime.sessions.list().find((s) => s.delegation?.prompt.startsWith(`Paper run step p0/review/r0/reviewer`) === true)
    await waitFor(() => runtime.sessions.get(reviewer?.id ?? '')?.delegation?.endedAt, (at) => at !== undefined, 'the reviewer to end')
    await runtime.host.enable('paper-pipeline')

    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })

  it('runs parallel code tasks in parallel sessions', async () => {
    const w = await world((dir) => ({ tasks: [{ id: 'a', kind: 'existing_data' }, { id: 'b', kind: 'existing_data' }], hold: { 'p0/review/r0/rebuttal-coder/a': join(dir, 'go'), 'p0/review/r0/rebuttal-coder/b': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)

    await untilWorking(runtime, run, 'p0/review/r0/rebuttal-coder/a')
    await untilWorking(runtime, run, 'p0/review/r0/rebuttal-coder/b')
    await release(w, 'go')

    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run).slice(3, 5).sort()).toEqual(['p0/review/r0/rebuttal-coder/a', 'p0/review/r0/rebuttal-coder/b'])
  })

  it('stops a run: cancels its working role session and starts nothing more', async () => {
    const w = await world((dir) => ({ hold: { 'p0/review/r0/reviewer': join(dir, 'never') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, 'p0/review/r0/reviewer')

    const stopped = await paperOf(runtime).stop(run.id)

    expect(stopped.status).toBe('stopped')
    const reviewer = runtime.sessions.list().find((s) => s.delegation?.prompt.startsWith(`Paper run step p0/review/r0/reviewer`) === true)
    await waitFor(() => runtime.sessions.get(reviewer?.id ?? '')?.status, (status) => status === 'idle', 'the reviewer to be cancelled')
    await paperOf(runtime).driver.kick(run.id)
    expect(keysOf(runtime, run)).toEqual(['p0/draft/r0/drafter', 'p0/review/r0/reviewer'])
  })

  it('adds the roles describe names that the settings lack at run start, with their A.2 agent', async () => {
    const w = await world()
    w.upstream.described = { ...w.upstream.described, roles: [...w.upstream.described.roles, { id: 'novelty-rechecker', stage: 'seed-ideas', a2: 'gemini-3.6-flash' }, { id: 'figure-maker', stage: 'draft', a2: 'gpt-9' }] }
    const runtime = await up(w)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await startRun(runtime)

    const { roles } = paperOf(runtime).settings()
    expect([roles['novelty-rechecker'], roles['figure-maker'], roles.reviewer]).toEqual(['opencode', 'fake', 'fake'])
    expect(logged).toHaveBeenCalledWith('paper-pipeline: the upstream describes roles the settings lack; they run on novelty-rechecker=opencode, figure-maker=fake')
    logged.mockRestore()
  })

  it('runs a role that no setting names on the run agent, and logs it once', async () => {
    const w = await world()
    w.upstream.draftRole = 'ghost-drafter'
    const runtime = await up(w)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const run = await startRun(runtime)

    await untilStatus(runtime, run, 'finished')

    expect(keysOf(runtime, run)[0]).toBe('p0/draft/r0/ghost-drafter')
    expect(logged.mock.calls.filter(([message]) => String(message).includes('ghost-drafter'))).toEqual([['paper-pipeline: next asked for the role ghost-drafter, which no setting names; it runs on fake']])
    logged.mockRestore()
  })

  it('lists sessions the run chat started on its own apart from the role sessions', async () => {
    const runtime = await up(await world())
    const run = await startRun(runtime)
    await untilStatus(runtime, run, 'finished')

    const started = await runtime.comms.askAgent(run.session, { agent: 'fake', prompt: 'pong' })

    expect(started.ok).toBe(true)
    expect(paperOf(runtime).get(run.id).chatSessions).toEqual([started.ok ? started.value.id : ''])
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })
})
