import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PaperRun } from '@mishu/protocol'
import { boot, holdFile, keysOf, newWorld, paperOf, release, removeWorld, shutDown, startRun, waitFor } from './helpers.ts'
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
  waitFor(view(runtime, run.id), (r) => r.passes.some((p) => p.stages.some((s) => s.rounds.some((k) => k.sessions.some((x) => x.key === `${run.id}/${key}` && x.state === 'working')))), `${key} to be working`)

const HAPPY_KEYS = ['1/draft/-/-', '1/review/0/-', '1/plan/0/-', '1/code/0/t1', '1/enhance/0/-', '1/review/1/-']

describe('paper run driver', () => {
  it('runs every step in its own assigned child of the run session, in order, until next says done', async () => {
    const runtime = await up(await world())
    const run = await startRun(runtime)

    const finished = await untilStatus(runtime, run, 'finished')

    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
    const children = runtime.sessions.list().filter((s) => s.parent === run.session)
    expect(children.map((c) => c.delegation?.via)).toEqual(HAPPY_KEYS.map(() => 'assign'))
    expect(new Set(children.map((c) => c.cwd))).toEqual(new Set([run.dir]))
    expect(children.map((c) => c.title).sort()).toEqual(['Drafter, draft', 'Enhancer, review round 0', 'Rebuttal coder, review round 0 task t1', 'Rebuttal planner, review round 0', 'Reviewer, review round 0', 'Reviewer, review round 1'])
    expect(finished.step).toEqual({ step: 'done', reason: 'accepted', scores: [5, 8] })
    expect(finished.passes.map((p) => [p.n, p.cause, p.stages.map((s) => `${s.group} ${s.stage} ${s.rounds.map((k) => `${String(k.k)}:${String(k.score)}:${k.sessions.map((x) => x.role).join('+')}`).join(' ')}`)])).toEqual([
      [1, 'start', ['3.5-3.6 draft 0:undefined:drafter', '3.5-3.6 review 0:5:reviewer+rebuttal-planner+rebuttal-coder+enhancer 1:8:reviewer']],
    ])
    expect(await readFile(join(run.dir, 'target.pdf'), 'utf8')).toBe('%PDF-1.4 target paper\n')
    const results = runtime.comms.messages(run.session).filter((m) => m.kind === 'result')
    expect(results.map((m) => m.text)).toContain('attempt 1 of review/1/- wrote rounds/1/review.json')
  })

  it('takes the role line from the step table, with the key on the first line', async () => {
    const runtime = await up(await world())
    const run = await startRun(runtime)
    await untilStatus(runtime, run, 'finished')

    const coder = runtime.sessions.list().find((s) => s.parent === run.session && s.delegation?.prompt.includes('/code/0/t1') === true)
    const upstream = paperOf(runtime).settings().upstream
    expect(coder?.delegation?.prompt).toBe(
      `Paper run step ${run.id}/1/code/0/t1\nRead ${upstream}/skills/peer-review-drafting/roles/rebuttal-coder.md in full and follow it. Run directory: ${run.dir}. Round: 0. Task: t1.`,
    )
  })

  it('opens a new-data gate on ask_authors and goes on once the answer is written to author_responses', async () => {
    const runtime = await up(await world(() => ({ tasks: [{ id: 'n1', kind: 'new_data' }, { id: 't1', kind: 'existing_data' }] })))
    const run = await startRun(runtime)

    const waiting = await untilGate(runtime, run, 'new-data')
    expect(waiting.status).toBe('waiting')
    expect(waiting.gates).toEqual([{ kind: 'new-data', id: 'new-data-0', round: 0, taskIds: ['n1'] }])
    await expect(paperOf(runtime).answer(run.id, 'new-data-0', { kind: 'new-data', responses: { x9: 'no' } })).rejects.toThrow('asks about n1, not x9')

    await paperOf(runtime).answer(run.id, 'new-data-0', { kind: 'new-data', responses: { n1: 'We ran it on the full set; see table 3.' } })

    await untilStatus(runtime, run, 'finished')
    expect(await readFile(join(run.dir, 'rounds', '0', 'author_responses', 'n1.md'), 'utf8')).toBe('We ran it on the full set; see table 3.\n')
  })

  it('opens the stalled gate when two sessions for one step ended without its artifact, and a retry allows one more', async () => {
    const runtime = await up(await world(() => ({ skip: { 'review/1/-': 3 } })))
    const run = await startRun(runtime)

    const stalled = await untilGate(runtime, run, 'stalled')
    const gate = stalled.gates[0]
    expect(gate?.kind === 'stalled' ? [gate.id, gate.step, gate.sessions.length] : gate).toEqual([`stalled:${run.id}/1/review/1/-`, `${run.id}/1/review/1/-`, 2])
    expect(keysOf(runtime, run).filter((k) => k === '1/review/1/-')).toHaveLength(2)

    await paperOf(runtime).answer(run.id, `stalled:${run.id}/1/review/1/-`, { kind: 'stalled' })
    await untilGate(runtime, run, 'stalled')
    expect(keysOf(runtime, run).filter((k) => k === '1/review/1/-')).toHaveLength(3)

    await paperOf(runtime).answer(run.id, `stalled:${run.id}/1/review/1/-`, { kind: 'stalled' })
    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run).filter((k) => k === '1/review/1/-')).toHaveLength(4)
  })

  it('opens the budget gate when the rounds are spent, and extends through the upstream', async () => {
    const w = await world(() => ({ scores: [3, 4, 5, 9] }))
    const runtime = await up(w)
    const run = await startRun(runtime)

    const spent = await untilGate(runtime, run, 'budget')
    expect(spent.gates).toEqual([{ kind: 'budget', id: 'budget', reason: 'round budget spent' }])
    await paperOf(runtime).answer(run.id, 'budget', { kind: 'budget', rounds: 1, reason: 'one more round' })

    const finished = await untilStatus(runtime, run, 'finished')
    expect(w.upstream.calls).toContain(`extend ${run.dir} 1 one more round`)
    expect(finished.step).toEqual({ step: 'done', reason: 'accepted', scores: [3, 4, 5, 9] })
  })

  it('sends an invalid artifact back to a fresh session of the role that wrote it, with the error', async () => {
    const runtime = await up(await world(() => ({ broken: { 'review/0/-': 1 } })))
    const run = await startRun(runtime)

    await untilStatus(runtime, run, 'finished')

    const keys = keysOf(runtime, run)
    const fix = keys.find((k) => k.startsWith('1/review~'))
    expect(keys.slice(0, 3)).toEqual(['1/draft/-/-', '1/review/0/-', fix])
    expect(fix).toMatch(/^1\/review~[0-9a-f]{8}\/0\/-$/)
    const session = runtime.sessions.list().find((s) => s.delegation?.prompt.startsWith(`Paper run step ${run.id}/${fix ?? ''}`) === true)
    expect(session?.delegation?.prompt).toContain(`${join(run.dir, 'rounds', '0', 'review.json')}: score must be a number from 1 to 10, got 99`)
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
    const w = await world((dir) => ({ hold: { 'draft/-/-': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, '1/draft/-/-')

    await Promise.all(Array.from({ length: 8 }, () => paperOf(runtime).driver.kick(run.id)))

    expect(keysOf(runtime, run)).toEqual(['1/draft/-/-'])
    await release(w, 'go')
    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })

  it('counts a session cut by a restart as one attempt and starts the step once more after the restart', async () => {
    const w = await world((dir) => ({ hold: { 'review/0/-': holdFile({ dir } as World, 'go') } }))
    const first = await up(w)
    const run = await startRun(first)
    await untilWorking(first, run, '1/review/0/-')
    await down(first)

    const second = await up(w)
    await untilWorking(second, run, '1/review/0/-')
    expect(keysOf(second, run)).toEqual(['1/draft/-/-', '1/review/0/-', '1/review/0/-'])
    expect(paperOf(second).get(run.id).passes[0]?.stages[1]?.rounds[0]?.sessions.map((s) => s.state)).toEqual(['cut', 'working'])

    await release(w, 'go')
    await untilStatus(second, run, 'finished')
    expect(keysOf(second, run).filter((k) => k === '1/review/0/-')).toHaveLength(2)
  })

  it('opens the stalled gate when the second session of a step is also cut by a restart', async () => {
    const w = await world((dir) => ({ hold: { 'draft/-/-': join(dir, 'never') } }))
    let runtime = await up(w)
    const run = await startRun(runtime)
    for (let restart = 0; restart < 2; restart++) {
      await untilWorking(runtime, run, '1/draft/-/-')
      await down(runtime)
      runtime = await up(w)
    }

    const stalled = await untilGate(runtime, run, 'stalled')
    expect(stalled.gates.map((g) => g.kind)).toEqual(['stalled'])
    expect(keysOf(runtime, run)).toEqual(['1/draft/-/-', '1/draft/-/-'])
  })

  it('keeps watching a working step across disable and enable, without starting it again', async () => {
    const w = await world((dir) => ({ hold: { 'review/0/-': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, '1/review/0/-')

    await runtime.host.disable('paper-pipeline')
    expect(paperOf.bind(null, runtime)).toThrow('paper-pipeline is not running')
    await runtime.host.enable('paper-pipeline')
    await untilWorking(runtime, run, '1/review/0/-')
    expect(keysOf(runtime, run)).toEqual(['1/draft/-/-', '1/review/0/-'])

    await release(w, 'go')
    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })

  it('moves on after enable when a step ended while the plugin was off', async () => {
    const w = await world((dir) => ({ hold: { 'review/0/-': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, '1/review/0/-')

    await runtime.host.disable('paper-pipeline')
    await release(w, 'go')
    const reviewer = runtime.sessions.list().find((s) => s.delegation?.prompt.startsWith(`Paper run step ${run.id}/1/review/0/-`) === true)
    await waitFor(() => runtime.sessions.get(reviewer?.id ?? '')?.delegation?.endedAt, (at) => at !== undefined, 'the reviewer to end')
    await runtime.host.enable('paper-pipeline')

    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run)).toEqual(HAPPY_KEYS)
  })

  it('runs parallel code tasks in parallel sessions', async () => {
    const w = await world((dir) => ({ tasks: [{ id: 'a', kind: 'existing_data' }, { id: 'b', kind: 'existing_data' }], hold: { 'code/0/a': join(dir, 'go'), 'code/0/b': join(dir, 'go') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)

    await untilWorking(runtime, run, '1/code/0/a')
    await untilWorking(runtime, run, '1/code/0/b')
    await release(w, 'go')

    await untilStatus(runtime, run, 'finished')
    expect(keysOf(runtime, run).slice(3, 5).sort()).toEqual(['1/code/0/a', '1/code/0/b'])
  })

  it('stops a run: cancels its working role session and starts nothing more', async () => {
    const w = await world((dir) => ({ hold: { 'review/0/-': join(dir, 'never') } }))
    const runtime = await up(w)
    const run = await startRun(runtime)
    await untilWorking(runtime, run, '1/review/0/-')

    const stopped = await paperOf(runtime).stop(run.id)

    expect(stopped.status).toBe('stopped')
    const reviewer = runtime.sessions.list().find((s) => s.delegation?.prompt.startsWith(`Paper run step ${run.id}/1/review/0/-`) === true)
    await waitFor(() => runtime.sessions.get(reviewer?.id ?? '')?.status, (status) => status === 'idle', 'the reviewer to be cancelled')
    await paperOf(runtime).driver.kick(run.id)
    expect(keysOf(runtime, run)).toEqual(['1/draft/-/-', '1/review/0/-'])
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
