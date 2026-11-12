import { describe, expect, it } from 'vitest'
import { AgentRegistryEntry, ConfigOption, offers, SetConfigRequest, Session, valueLabel } from '@mishu/protocol'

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

describe('config options', () => {
  const grouped = ConfigOption.parse({
    id: 'model',
    name: 'Model',
    category: 'model',
    source: 'config-option',
    type: 'select',
    currentValue: 'b',
    options: [{ group: 'Big', name: 'Big', options: [{ value: 'b', name: 'Bee' }] }, { group: 'Small', name: 'Small', options: [{ value: 's', name: 'Ess' }] }],
  })

  it('finds a value inside a group and labels the current value by its name', () => {
    expect([offers(grouped, 's'), offers(grouped, 'x'), valueLabel(grouped)]).toEqual([true, false, 'Bee'])
  })

  it('keeps boolean settings and the advertised options on a stored session', () => {
    const parsed = Session.parse({ ...base, config: { fast: true, model: 'b' }, configOptions: [grouped] })
    expect([parsed.config, parsed.configOptions?.length]).toEqual([{ fast: true, model: 'b' }, 1])
  })

  it('accepts a boolean or a non-empty string as the value to set and rejects an empty string', () => {
    expect([SetConfigRequest.safeParse({ configId: 'fast', value: false }).success, SetConfigRequest.safeParse({ configId: 'model', value: 'x' }).success, SetConfigRequest.safeParse({ configId: 'model', value: '' }).success]).toEqual([true, true, false])
  })
})
