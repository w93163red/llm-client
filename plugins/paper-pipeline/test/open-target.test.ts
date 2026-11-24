import { afterEach, describe, expect, it } from 'vitest'
import { boot, newWorld, paperOf, removeWorld, shutDown, startRun, waitFor } from './helpers.ts'
import type { Runtime, World } from './helpers.ts'

const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

async function up(scenario: Parameters<typeof newWorld>[0]): Promise<{ world: World; runtime: Runtime }> {
  const world = await newWorld(scenario)
  worlds.push(world)
  const runtime = await boot(world)
  running.push(runtime)
  return { world, runtime }
}

const GATED = () => ({ tasks: [{ id: 'n1', kind: 'new_data' as const }] })

describe('where the run session opens while it waits', () => {
  it('is the run page with the decision, set when the run starts and gone once the gate is answered', async () => {
    const { runtime } = await up(GATED)
    const run = await startRun(runtime)
    const view = () => runtime.sessions.get(run.session)

    await waitFor(view, (session) => session?.waitingFor === 'new data', 'the waiting mark')
    expect(view()?.waitingAt).toBe(`#/page/paper-pipeline/runs/${run.id}/decision`)

    await paperOf(runtime).answer(run.id, 'new-data-0-0', { kind: 'new-data', responses: { n1: 'see table 3' } })
    await waitFor(view, (session) => session?.waitingFor === undefined, 'the mark to go')
    expect(view()?.waitingAt).toBeUndefined()
  })

  it('is set again after a restart, and dropped when the plugin is disabled', async () => {
    const world = await newWorld(GATED)
    worlds.push(world)
    const first = await boot(world)
    const run = await startRun(first)
    await waitFor(() => first.sessions.get(run.session)?.waitingFor, (reason) => reason === 'new data', 'the mark')
    await shutDown(first)

    const second = await boot(world)
    running.push(second)
    const page = `#/page/paper-pipeline/runs/${run.id}/decision`
    await waitFor(() => second.sessions.get(run.session)?.waitingAt, (at) => at === page, 'the target after the restart')

    await second.host.disable('paper-pipeline')
    expect(second.sessions.get(run.session)?.waitingAt).toBeUndefined()
    await second.host.enable('paper-pipeline')
    await waitFor(() => second.sessions.get(run.session)?.waitingAt, (at) => at === page, 'the target after enable')
  })
})
