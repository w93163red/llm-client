import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CreatePaperRunRequest } from '@mishu/protocol'
import { DEFAULT_STAGE_TABLE, defaultRoleAgents, ROLES, STAGE_ORDER } from '../src/stages.ts'
import { headOf, keyLine, keyOf, parseKey } from '../src/driver.ts'

interface Described {
  readonly stages: readonly { readonly id: string; readonly section: string }[]
  readonly roles: readonly { readonly id: string; readonly stage: string; readonly a2: string }[]
}

describe('Table 1 and the role table', () => {
  it('lists the stages in the order a run takes them, starting at limitations', () => {
    expect(STAGE_ORDER).toEqual(['limitations', 'seed-ideas', 'baseline', 'subset', 'full-set', 'spec-filter', 'evolution', 'select', 'ablation', 'draft', 'review', 'meta', 'method-audit', 'score-audit'])
    expect(DEFAULT_STAGE_TABLE.map((stage) => stage.section)).toEqual(['3.1', '3.1', '3.2', '3.2', '3.2', '3.2', '3.3', '3.3', '3.4', '3.5', '3.5', '3.6', '3.6', '3.6'])
  })

  it('defaults every coding role and the enhancer to Claude Code and every other role to OpenCode (A.2)', () => {
    const agents = defaultRoleAgents()
    expect(Object.entries(agents).filter(([, agent]) => agent === 'claude').map(([role]) => role)).toEqual([
      'baseline-coder',
      'subset-coder',
      'subset-engineer',
      'full-set-coder',
      'full-set-engineer',
      'spec-checker',
      'ablation-coder',
      'rebuttal-coder',
      'enhancer',
      'method-auditor',
      'score-reproducer',
    ])
    expect(Object.values(agents).filter((agent) => agent === 'opencode')).toHaveLength(Object.keys(ROLES).length - 11)
  })

  it('equals pipeline.py describe: every stage with its section in order, and every role with its stage and A.2 agent', async () => {
    const described = JSON.parse(await readFile(join(import.meta.dirname, 'fixtures', 'upstream', 'describe.json'), 'utf8')) as Described
    expect(described.stages).toEqual(DEFAULT_STAGE_TABLE)
    expect(described.roles.map((r) => [r.id, `${r.stage} ${r.a2}`])).toEqual(Object.entries(ROLES).map(([role, row]) => [role, `${row.stage} ${row.a2}`]))
  })

  it('has no request field that starts a run at a stage', () => {
    const target = { kind: 'arxiv', id: '2609.19644' }
    expect(CreatePaperRunRequest.safeParse({ target }).success).toBe(true)
    expect(CreatePaperRunRequest.safeParse({ target, stage: 'draft' }).success).toBe(false)
  })
})

describe('step keys', () => {
  it('round-trip through the first line of the delegation prompt, with or without a retry suffix', () => {
    const key = 'p1/review/r0/rebuttal-coder/t1'
    expect(parseKey(key)).toEqual({ pass: 1, stage: 'review', round: 0, role: 'rebuttal-coder', task: 't1' })
    expect(parseKey('p0/limitations/r2/limitation-verifier~0a1b2c3d')).toEqual({ pass: 0, stage: 'limitations', round: 2, role: 'limitation-verifier' })
    expect(parseKey('p0/Writing/r0/drafter')).toBeUndefined()
    expect(parseKey('p0/draft/r0/ghost-writer')).toEqual({ pass: 0, stage: 'draft', round: 0, role: 'ghost-writer' })
    expect(parseKey('p0/draft/r0/Ghost')).toBeUndefined()
    expect(keyOf({ delegation: { via: 'assign', prompt: `${keyLine(key, 'refine')}\nRead the role file.` } })).toBe(key)
    expect(headOf({ delegation: { via: 'assign', prompt: keyLine(key, 'critic') } })).toEqual({ key, side: 'critic' })
    expect(keyOf({ delegation: { via: 'assign', prompt: `Paper run step ${key}` } })).toBeUndefined()
    expect(keyOf({ delegation: { via: 'assign', prompt: `Please look at ${keyLine(key, 'refine')}` } })).toBeUndefined()
    expect(keyOf({})).toBeUndefined()
  })
})
