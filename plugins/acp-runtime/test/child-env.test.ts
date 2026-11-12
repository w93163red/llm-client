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

  it('lets the entry env win over the inherited value of the same name', () => {
    const entry: AgentRegistryEntry = { id: 'fake', command: 'x', args: [], envDropPatterns: ['SECRET'], env: { MODE: 'fake', PATH: '/entry' }, strictMode: { via: 'agent-config' } }

    expect(childEnv(entry, { PATH: '/bin', MODE: 'real', SECRET: 's' })).toEqual({ PATH: '/entry', MODE: 'fake' })
  })
})
