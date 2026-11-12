import { mkdir, rm, stat, truncate } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import fc from 'fast-check'
import { AgentRegistry, AgentsService, SessionService, SessionsService } from '@mishu/acp-runtime'
import { Session } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { createMishuServer } from '../../../../apps/server/src/index.ts'
import type { MishuServer } from '../../../../apps/server/src/index.ts'
import { SessionStore } from '../../../../plugins/acp-runtime/src/store.ts'
import { isolationEnv } from '../../isolation.ts'

export const SESSION_ID = 'formal'
const TS = '2026-11-11T00:00:00.000Z'
const RUNS_DIR = join(import.meta.dirname, '../../../../.scratch/formal-server/runs')

export const numRuns = Number(process.env['MISHU_FORMAL_RUNS'] ?? '150')
export const seed = process.env['MISHU_FORMAL_SEED'] === undefined ? undefined : Number(process.env['MISHU_FORMAL_SEED'])

export type Command =
  | { readonly op: 'append'; readonly count: number }
  | { readonly op: 'flush' }
  | { readonly op: 'restart' }
  | { readonly op: 'crash'; readonly keepPermille: number }
  | { readonly op: 'corrupt'; readonly atPermille: number }
  | { readonly op: 'open' }
  | { readonly op: 'receive'; readonly frames: number }
  | { readonly op: 'cut' }
  | { readonly op: 'reload' }

type Weighted = { readonly arbitrary: fc.Arbitrary<Command>; readonly weight: number }

export const storeCommands: Weighted[] = [
  { arbitrary: fc.record({ op: fc.constant('append' as const), count: fc.integer({ min: 1, max: 3 }) }), weight: 4 },
  { arbitrary: fc.constant({ op: 'flush' as const }), weight: 1 },
  { arbitrary: fc.constant({ op: 'restart' as const }), weight: 1 },
  { arbitrary: fc.record({ op: fc.constant('crash' as const), keepPermille: fc.integer({ min: 0, max: 1000 }) }), weight: 1 },
  { arbitrary: fc.record({ op: fc.constant('corrupt' as const), atPermille: fc.integer({ min: 0, max: 999 }) }), weight: 1 },
]

export const clientCommands: Weighted[] = [
  { arbitrary: fc.constant({ op: 'open' as const }), weight: 3 },
  { arbitrary: fc.record({ op: fc.constant('receive' as const), frames: fc.integer({ min: 1, max: 8 }) }), weight: 5 },
  { arbitrary: fc.constant({ op: 'cut' as const }), weight: 2 },
  { arbitrary: fc.constant({ op: 'reload' as const }), weight: 1 },
]

export function commandSequence(commands: readonly Weighted[]): fc.Arbitrary<Command[]> {
  return fc.array(fc.oneof(...commands), { minLength: 4, maxLength: 30, size: 'max' })
}

export function session(): Session {
  return Session.parse({
    id: SESSION_ID,
    agent: 'fake',
    owner: 'formal',
    cwd: '/work',
    extraDirs: [],
    appMode: 'default',
    config: {},
    title: 'Formal',
    titleLocked: false,
    started: false,
    unseen: false,
    unsent: [],
    gone: false,
    archivedAt: null,
    createdAt: TS,
    updatedAt: TS,
  })
}

export async function freshDir(): Promise<string> {
  await mkdir(RUNS_DIR, { recursive: true })
  const dir = join(RUNS_DIR, `${String(process.pid)}-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`)
  await mkdir(dir, { recursive: true })
  return dir
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export function eventsFile(dataDir: string): string {
  return join(dataDir, 'sessions', `${SESSION_ID}.events.jsonl`)
}

export async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

export class RecordIds {
  #next = 1

  drafts(count: number): EventDraft[] {
    return Array.from({ length: count }, () => ({ kind: 'title', text: `r${String(this.#next++)}` }))
  }
}

export async function cutQueuedBytes(path: string, durable: number, keepPermille: number): Promise<number> {
  const full = await fileSize(path)
  const kept = durable + Math.floor(((full - durable) * keepPermille) / 1000)
  if (full > 0) await truncate(path, kept)
  return kept
}

export interface Lifetime {
  readonly server: MishuServer
  readonly store: SessionStore
}

export async function startLifetime(dataDir: string): Promise<Lifetime> {
  const store = await SessionStore.open({ dir: dataDir, onProblem: () => undefined })
  const server = await createMishuServer({
    dataDir,
    env: { ...process.env, ...isolationEnv(dirname(dataDir)) },
    host: '127.0.0.1',
    port: 0,
    heartbeatMs: 3_600_000,
    webDir: undefined,
    builtins: {
      'acp-runtime': {
        essential: true,
        provides: [AgentsService, SessionsService],
        async apply(ctx) {
          const agents = await AgentRegistry.open({ dataDir, env: {} })
          ctx.provide(AgentsService, agents)
          ctx.provide(SessionsService, new SessionService({ store, agents }))
        },
      },
    },
  })
  return { server, store }
}
