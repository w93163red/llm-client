import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PaperTrajectory, SessionId } from '@mishu/protocol'
import type { PaperGate, PaperRoleSession, PaperRun } from '@mishu/protocol'

export type Fixture = 'fresh' | 'running' | 'finished'

export function trajectoryOf(name: Fixture): PaperTrajectory {
  return PaperTrajectory.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'status', `${name}.json`), 'utf8')))
}

export interface RunOptions {
  readonly status?: PaperRun['status']
  readonly gates?: readonly PaperGate[]
  readonly state?: (key: string) => PaperRoleSession['state'] | undefined
}

export function runOf(name: Fixture, options: RunOptions = {}): PaperRun {
  const trajectory = trajectoryOf(name)
  let count = 0
  const passes = trajectory.passes.map((pass) => ({
    n: pass.index,
    stages: pass.stages.map((stage) => ({
      stage: stage.stage,
      group: stage.section,
      rounds: stage.rounds.map((round) => ({
        k: round.k,
        sessions: round.sessions.flatMap((session): PaperRoleSession[] => {
          const state = options.state?.(session.key) ?? (session.state === 'pending' ? undefined : 'ended')
          if (state === undefined) return []
          count += 1
          return [{ role: session.role, side: session.side, agent: session.a2 === 'claude-code' ? 'claude' : 'opencode', session: SessionId.parse(`s${String(count)}`), key: session.key, ...(session.task === undefined ? {} : { task: session.task }), state, startedAt: '2026-11-23T10:00:00.000Z', files: [] }]
        }),
      })),
    })),
  }))
  const run: unknown = {
    id: 'demo',
    title: 'Demo paper',
    dir: '/runs',
    session: 'root',
    upstream: '/upstream',
    createdAt: '2026-11-23T10:00:00.000Z',
    status: options.status ?? (name === 'finished' ? 'finished' : 'working'),
    passes,
    gates: [...(options.gates ?? [])],
    chatSessions: ['chat'],
  }
  return run as PaperRun
}
