import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { boot, newWorld, paperOf, release, removeWorld, shutDown, startRun, waitFor } from '../../../../plugins/paper-pipeline/test/helpers.ts'
import type { Runtime, World } from '../../../../plugins/paper-pipeline/test/helpers.ts'

const DRAFTER = 'p0/draft/r0/drafter'
const REVIEWER = 'p0/review/r0/reviewer'
const ASK_MS = 700
const APPLY_TIMEOUT_MS = 100

const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

async function reviewerSessionsWorking(userKicks: boolean): Promise<number> {
  const world = await newWorld((dir) => ({ hold: { [DRAFTER]: join(dir, 'go'), [REVIEWER]: join(dir, 'never') } }))
  worlds.push(world)
  const runtime = await boot(world, { applyTimeoutMs: APPLY_TIMEOUT_MS })
  running.push(runtime)
  const run = await startRun(runtime)
  await waitFor(() => runtime.sessions.list().length, (n) => n >= 2, 'the drafter session')
  const real = runtime.comms.askAgent.bind(runtime.comms)
  runtime.comms.askAgent = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, ASK_MS))
    return real(...args)
  }
  await release(world, 'go')
  const [drafter] = runtime.sessions.list().filter((s) => s.parent === run.session)
  await waitFor(() => runtime.sessions.get(drafter?.id ?? '')?.delegation?.endedAt, (at) => at !== undefined, 'the drafter to end')
  await new Promise((resolve) => setTimeout(resolve, 80))

  await runtime.host.disable('paper-pipeline')
  await runtime.host.enable('paper-pipeline')
  if (userKicks) await paperOf(runtime).driver.kick(run.id)
  await new Promise((resolve) => setTimeout(resolve, ASK_MS * 3))

  return runtime.sessions.list().filter((s) => s.parent === run.session && s.delegation?.prompt.startsWith(`Paper run step ${REVIEWER} `) === true && s.delegation.endedAt === undefined).length
}

it('starts one session per step when nobody kicks the run while the disabled driver still awaits askAgent', async () => {
  expect(await reviewerSessionsWorking(false)).toBe(1)
}, 30_000)

it('starts one session per step when the driver is kicked right after the plugin is enabled, while the disabled driver still awaits askAgent', async () => {
  expect(await reviewerSessionsWorking(true)).toBe(1)
}, 30_000)
