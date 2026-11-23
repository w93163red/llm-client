import { join } from 'node:path'
import { acpRuntime, SessionsService } from '@mishu/acp-runtime'
import { agentComms, AgentCommsService } from '@mishu/agent-comms'
import { PluginHost } from '@mishu/plugin-host'
import { afterEach, expect, it } from 'vitest'
import { paperPipeline, PaperRunsKey } from '../../../../plugins/paper-pipeline/src/index.ts'
import { FakeUpstream } from '../../../../plugins/paper-pipeline/test/fake-upstream.ts'
import { newWorld, paperOf, release, removeWorld, ROLE_HOOK, shutDown, startRun, waitFor } from '../../../../plugins/paper-pipeline/test/helpers.ts'
import type { Runtime, World } from '../../../../plugins/paper-pipeline/test/helpers.ts'

const DRAFTER = 'p0/draft/r0/drafter'
const REVIEWER = 'p0/review/r0/reviewer'
const ASK_MS = 700
const APPLY_TIMEOUT_MS = 100

// The helper `boot` with the host's teardown bound cut from 5 s to 100 ms, so that a slow askAgent outlasts it in a test.
async function bootWithShortTeardown(world: World): Promise<Runtime> {
  const dataDir = join(world.dir, 'data')
  const env = { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_PROMPT_HOOK: ROLE_HOOK, MISHU_PAPER_HARNESS: world.scenario, MISHU_PAPER_HARNESS_STATE: join(world.dir, 'harness-state') }
  const host = new PluginHost({
    applyTimeoutMs: APPLY_TIMEOUT_MS,
    builtins: {
      'acp-runtime': acpRuntime({ dataDir, env }),
      'agent-comms': agentComms({ dataDir }),
      'paper-pipeline': paperPipeline({ dataDir, env, upstream: world.upstream }),
    },
  })
  await host.boot()
  const sessions = host.service(SessionsService)
  const comms = host.service(AgentCommsService)
  const paper = host.service(PaperRunsKey)
  if (!sessions || !comms || !paper) throw new Error(`plugins did not start: ${JSON.stringify(host.statuses())}`)
  await paper.updateSettings({ runAgent: 'fake', roles: Object.fromEntries(Object.keys(paper.settings().roles).map((role) => [role, 'fake'])) })
  return { host, sessions, comms, paper, dataDir }
}

const worlds: World[] = []
const running: Runtime[] = []

afterEach(async () => {
  for (const runtime of running.splice(0)) await shutDown(runtime)
  for (const world of worlds.splice(0)) await removeWorld(world)
})

async function reviewerSessionsWorking(userKicks: boolean): Promise<number> {
  const created = await newWorld((dir) => ({ hold: { [DRAFTER]: join(dir, 'go'), [REVIEWER]: join(dir, 'never') } }))
  const world = { ...created, upstream: new FakeUpstream() }
  worlds.push(world)
  const runtime = await bootWithShortTeardown(world)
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

// Recorded as `breaks` in expected.txt: Driver.kick does not wait for Driver.start, which waits for the disabled driver's
// askAgent. No route of PaperRuns kicks an existing run with a pending step in that window today.
it('starts one session per step when the driver is kicked right after the plugin is enabled, while the disabled driver still awaits askAgent', async () => {
  expect(await reviewerSessionsWorking(true)).toBe(1)
}, 30_000)
