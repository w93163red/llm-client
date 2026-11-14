import { describe, expect, it } from 'vitest'
import type { AgentRegistryEntry } from '@mishu/protocol'
import { builtinEntries, childEnv } from '../src/agents.ts'

const claude = builtinEntries({}, '/data').find((entry) => entry.id === 'claude')

describe('childEnv', () => {
  it('drops an exact name and every name under a wildcard prefix, and keeps the rest', () => {
    if (claude === undefined) throw new Error('no claude entry')
    const env = { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SSE_PORT: '9', CLAUDECODEX: 'kept', HOME: '/home/me' }

    expect(childEnv(claude, env)).toEqual({ PATH: '/bin', CLAUDECODEX: 'kept', HOME: '/home/me' })
  })

  it('keeps the switch that forces the user\'s own skill-review hook on out of Claude, so only the app reviews', () => {
    if (claude === undefined) throw new Error('no claude entry')
    expect(childEnv(claude, { PATH: '/bin', CLAUDE_SKILL_REVIEW: '1', CLAUDE_SKILL_REVIEW_INTERVAL: '5' })).toEqual({ PATH: '/bin', CLAUDE_SKILL_REVIEW_INTERVAL: '5' })
  })

  it('lets the entry env win over the inherited value of the same name', () => {
    const entry: AgentRegistryEntry = { id: 'fake', command: 'x', args: [], envDropPatterns: ['SECRET'], env: { MODE: 'fake', PATH: '/entry' }, strictMode: { via: 'agent-config' } }

    expect(childEnv(entry, { PATH: '/bin', MODE: 'real', SECRET: 's' })).toEqual({ PATH: '/entry', MODE: 'fake' })
  })

  it('keeps the server password and its hash out of every agent', () => {
    const claude = builtinEntries({}, '/data').find((entry) => entry.id === 'claude')
    if (claude === undefined) throw new Error('no claude entry')
    expect(childEnv(claude, { PATH: '/bin', MISHU_PASSWORD: 'hunter2hunter2', MISHU_HASHED_PASSWORD: 'scrypt:x', MISHU_PORT: '1' })).toEqual({ PATH: '/bin', MISHU_PORT: '1' })
  })
})
