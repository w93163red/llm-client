import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { NextStep } from '../../../../plugins/paper-pipeline/src/upstream.ts'
import { FakeUpstream } from '../../../../plugins/paper-pipeline/test/fake-upstream.ts'
import { boot, keysOf, newWorld, paperOf, release, removeWorld, shutDown, startRun, waitFor } from '../../../../plugins/paper-pipeline/test/helpers.ts'
import type { Runtime, World } from '../../../../plugins/paper-pipeline/test/helpers.ts'

// The python `next` reads the run's files while it runs. This upstream holds its answer back after it has read them.
class SlowNext extends FakeUpstream {
  hold: Promise<void> | undefined

  override async next(upstream: string, dir: string): Promise<NextStep> {
    const step = await super.next(upstream, dir)
    await this.hold
    return step
  }
}

const DRAFTER = 'p0/draft/r0/drafter'
const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

// Finding 2 at d1c6556: a session finished its step while a tick held an older answer of `next`, and the tick started the
// step again although its artifact was on disk. #ensure now asks `next` again when a session of the step ended after it.
it('starts no session for a step whose artifact next has since found written', async () => {
  const created = await newWorld((dir) => ({ hold: { [DRAFTER]: join(dir, 'go') } }))
  const world = { ...created, upstream: new SlowNext() }
  worlds.push(world)
  const runtime = await boot(world)
  running.push(runtime)
  const run = await startRun(runtime)
  await waitFor(() => keysOf(runtime, run), (keys) => keys.includes(DRAFTER), 'the drafter session')

  let answer: () => void = () => undefined
  world.upstream.hold = new Promise<void>((resolve) => {
    answer = resolve
  })
  const tick = paperOf(runtime).driver.kick(run.id)
  await waitFor(() => world.upstream.calls.filter((call) => call.startsWith('next')).length, (n) => n >= 2, 'the second next')
  await release(world, 'go')
  const [drafter] = runtime.sessions.list().filter((s) => s.parent === run.session)
  await waitFor(() => runtime.sessions.get(drafter?.id ?? '')?.delegation?.endedAt, (at) => at !== undefined, 'the drafter to end')
  expect(existsSync(join(run.dir, 'pass-0', '07-paper', 'paper', 'main.pdf')), 'the artifact is on disk').toBe(true)
  answer()
  await tick

  expect(keysOf(runtime, run).filter((key) => key === DRAFTER)).toHaveLength(1)
})
