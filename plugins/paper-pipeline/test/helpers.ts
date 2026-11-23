import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { acpRuntime, SessionsService } from '@mishu/acp-runtime'
import { agentComms, AgentCommsService } from '@mishu/agent-comms'
import { PluginHost } from '@mishu/plugin-host'
import type { PaperRoleId, PaperRun } from '@mishu/protocol'
import { keyOf, paperPipeline, PaperRunsKey, ROLES } from '../src/index.ts'
import type { Scenario } from './harness/role.ts'
import { FakeUpstream } from './fake-upstream.ts'

export const ROLE_HOOK = join(import.meta.dirname, 'harness', 'role.ts')
const SCRATCH = join(import.meta.dirname, '..', '..', '..', '.scratch')

export interface World {
  readonly dir: string
  readonly scenario: string
  readonly upstream: FakeUpstream
}

export async function newWorld(scenario: (dir: string) => Scenario = () => ({})): Promise<World> {
  await mkdir(SCRATCH, { recursive: true })
  const dir = await realpath(await mkdtemp(join(SCRATCH, 'paper-tests-')))
  const path = join(dir, 'scenario.json')
  await writeFile(path, JSON.stringify(scenario(dir)))
  return { dir, scenario: path, upstream: new FakeUpstream() }
}

export async function removeWorld(world: World): Promise<void> {
  await rm(world.dir, { recursive: true, force: true })
}

export const allFake = Object.fromEntries(Object.keys(ROLES).map((role) => [role, 'fake'])) as Record<PaperRoleId, 'fake'>

export async function boot(world: World, options: { readonly applyTimeoutMs?: number } = {}) {
  const dataDir = join(world.dir, 'data')
  const env = { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_PROMPT_HOOK: ROLE_HOOK, MISHU_PAPER_HARNESS: world.scenario, MISHU_PAPER_HARNESS_STATE: join(world.dir, 'harness-state') }
  const host = new PluginHost({
    ...options,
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
  await paper.updateSettings({ runAgent: 'fake', roles: allFake })
  return { host, sessions, comms, paper, dataDir }
}

export type Runtime = Awaited<ReturnType<typeof boot>>

export async function shutDown(runtime: Runtime): Promise<void> {
  await runtime.host.dispose()
  await runtime.sessions.close()
}

export const paperOf = (runtime: Runtime) => {
  const paper = runtime.host.service(PaperRunsKey)
  if (!paper) throw new Error(`paper-pipeline is not running: ${JSON.stringify(runtime.host.statuses())}`)
  return paper
}

export async function startRun(runtime: Runtime): Promise<PaperRun> {
  const { upload } = await paperOf(runtime).upload(Buffer.from('%PDF-1.4 target paper\n'))
  return paperOf(runtime).create({ target: { kind: 'upload', upload, name: 'target.pdf' } })
}

export async function waitFor<T>(read: () => T, done: (value: T) => boolean, what: string, timeoutMs = 20_000): Promise<T> {
  const started = Date.now()
  for (;;) {
    const value = read()
    if (done(value)) return value
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}; last value ${JSON.stringify(value)}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export function keysOf(runtime: Runtime, run: PaperRun): string[] {
  return runtime.sessions
    .list()
    .filter((s) => s.parent === run.session)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .flatMap((s) => {
      const key = keyOf(s)
      return key === undefined ? [] : [key]
    })
}

export const release = (world: World, name: string) => writeFile(join(world.dir, name), '')
export const holdFile = (world: World, name: string) => join(world.dir, name)
