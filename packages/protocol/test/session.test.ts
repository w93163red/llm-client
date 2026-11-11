import { describe, expect, it } from 'vitest'
import { AgentRegistryEntry, Session } from '@mishu/protocol'

const base = {
  id: 's-1',
  agent: 'fake',
  owner: 'ling',
  cwd: '/work/app',
  extraDirs: [],
  appMode: 'default',
  config: {},
  title: 'New session',
  titleLocked: false,
  started: false,
  unseen: false,
  unsent: [],
  gone: false,
  archivedAt: null,
  createdAt: '2026-11-10T22:41:00.000Z',
  updatedAt: '2026-11-10T22:41:00.000Z',
}

describe('Session', () => {
  it('keeps finishedAt and unseen when present', () => {
    const parsed = Session.parse({ ...base, finishedAt: '2026-11-10T22:42:00.000Z', unseen: true })
    expect([parsed.finishedAt, parsed.unseen]).toEqual(['2026-11-10T22:42:00.000Z', true])
  })

  it('accepts a record without finishedAt', () => {
    expect(Session.parse(base).finishedAt).toBeUndefined()
  })

  it('rejects a malformed finishedAt at that field', () => {
    const result = Session.safeParse({ ...base, finishedAt: 'yesterday' })
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['finishedAt']])
  })
})

describe('AgentRegistryEntry', () => {
  it('accepts the agent-config strict mode and an env map', () => {
    const entry = AgentRegistryEntry.parse({
      id: 'opencode',
      command: 'opencode',
      args: ['acp'],
      envDropPatterns: [],
      env: { FOO: 'bar' },
      strictMode: { via: 'agent-config' },
    })
    expect(entry.strictMode).toEqual({ via: 'agent-config' })
    expect(entry.env).toEqual({ FOO: 'bar' })
  })
})
