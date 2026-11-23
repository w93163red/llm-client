import { describe, expect, it } from 'vitest'
import { CreatePaperRunRequest } from '@mishu/protocol'
import { defaultRoleAgents, invalidOwner, ROLE_STEPS, ROLES, STAGE_ORDER, STAGES } from '../src/stages.ts'
import { formatKey, keyOf, parseKey } from '../src/driver.ts'

describe('Table 1 and the role table', () => {
  it('lists the stages in the order a run takes them, starting at limitations', () => {
    expect(STAGE_ORDER).toEqual(['limitations', 'seed-ideas', 'baseline', 'subset', 'full-set', 'evolution', 'select', 'ablation', 'draft', 'review', 'meta'])
    expect(STAGE_ORDER.map((stage) => STAGES[stage].group)).toEqual(['3.1', '3.1', '3.2', '3.2', '3.2', '3.3', '3.3', '3.4', '3.5-3.6', '3.5-3.6', '3.5-3.6'])
  })

  it('defaults every coding role and the enhancer to Claude Code and every other role to OpenCode (A.2)', () => {
    const agents = defaultRoleAgents()
    expect(Object.entries(agents).filter(([, agent]) => agent === 'claude').map(([role]) => role)).toEqual([
      'baseline-coder',
      'subset-coder',
      'subset-engineer',
      'full-set-coder',
      'full-set-engineer',
      'ablation-coder',
      'rebuttal-coder',
      'enhancer',
    ])
    expect(Object.values(agents).filter((agent) => agent === 'opencode')).toHaveLength(Object.keys(ROLES).length - 8)
  })

  it('names a role for every step of the peer-review-drafting contract', () => {
    expect(Object.fromEntries(Object.entries(ROLE_STEPS).map(([step, { role }]) => [step, role]))).toEqual({
      draft: 'drafter',
      review: 'reviewer',
      plan: 'rebuttal-planner',
      code: 'rebuttal-coder',
      enhance: 'enhancer',
      finalize: 'enhancer',
    })
  })

  it('has no request field that starts a run at a stage', () => {
    const target = { kind: 'arxiv', id: '2609.19644' }
    expect(CreatePaperRunRequest.safeParse({ target }).success).toBe(true)
    expect(CreatePaperRunRequest.safeParse({ target, stage: 'draft' }).success).toBe(false)
  })
})

describe('invalidOwner, on the error texts loop.py writes', () => {
  it('sends each invalid file back to the role that wrote it', () => {
    expect(invalidOwner('/r/rounds/1/review.json: score must be a number from 1 to 10, got 99', [])).toEqual({ kind: 'role', step: 'review', round: 1 })
    expect(invalidOwner("/r/rounds/0/tasks.json: task t1 addresses unknown review items ['W9']", [])).toEqual({ kind: 'role', step: 'plan', round: 0 })
    expect(invalidOwner('/r/rounds/2/final_changes.md: final pass changed sources outside the abstract and conclusion', [])).toEqual({ kind: 'role', step: 'finalize', round: 2 })
    expect(invalidOwner('/r/paper/main.tex: after the enhancer of round 1 the counted part ends on page 10, past page_limit 9', [0, 1])).toEqual({ kind: 'role', step: 'enhance', round: 1 })
    expect(invalidOwner('/r/paper/main.pdf: missing; run latexmk -pdf main.tex in /r/paper', [])).toEqual({ kind: 'role', step: 'draft' })
    expect(invalidOwner('/r/paper/main.pdf: older than /r/paper/main.tex; run latexmk', [0])).toEqual({ kind: 'role', step: 'enhance', round: 0 })
  })

  it('turns changed inputs into the files that changed, and leaves an unowned file to the user', () => {
    expect(invalidOwner("/r/inputs.lock.json: inputs changed since they were pinned at 2026-11-23T00:00:00Z (first next): ['/w/results.md', '/w/idea.md']. Any stage that read the old version must run again", [])).toEqual({
      kind: 'inputs',
      files: ['/w/results.md', '/w/idea.md'],
    })
    expect(invalidOwner('run.json: max_rounds is 3 but round_budget_log ends at 2', [])).toEqual({ kind: 'none' })
  })
})

describe('step keys', () => {
  it('round-trips through the first line of the delegation prompt', () => {
    const key = formatKey({ run: '20261123-abcd1234', pass: 1, step: 'code', round: 0, task: 't1' })
    expect(key).toBe('20261123-abcd1234/1/code/0/t1')
    expect(parseKey(key)).toEqual({ run: '20261123-abcd1234', pass: 1, step: 'code', round: 0, task: 't1' })
    expect(parseKey('r/1/draft/-/-')).toEqual({ run: 'r', pass: 1, step: 'draft' })
    expect(keyOf({ delegation: { via: 'assign', prompt: `Paper run step ${key}\nRead the role file.` } })).toBe(key)
    expect(keyOf({ delegation: { via: 'assign', prompt: `Please look at Paper run step ${key}` } })).toBeUndefined()
    expect(keyOf({})).toBeUndefined()
  })
})
