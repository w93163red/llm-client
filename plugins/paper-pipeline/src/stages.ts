import { join } from 'node:path'
import type { AgentId, PaperGroupId, PaperRoleId, PaperRoleSide, PaperStageId } from '@mishu/protocol'

export interface StageRow {
  readonly group: PaperGroupId
  readonly critic?: PaperRoleId
  readonly refine?: PaperRoleId
}

// The paper's Table 1, in the order a run takes it. A run always starts at 'limitations'.
export const STAGES: Readonly<Record<PaperStageId, StageRow>> = {
  limitations: { group: '3.1', critic: 'limitation-verifier', refine: 'limitation-extractor' },
  'seed-ideas': { group: '3.1', critic: 'novelty-checker', refine: 'idea-generator' },
  baseline: { group: '3.2' },
  subset: { group: '3.2', critic: 'subset-critic', refine: 'subset-engineer' },
  'full-set': { group: '3.2', critic: 'full-set-critic', refine: 'full-set-engineer' },
  evolution: { group: '3.3', refine: 'idea-evolver' },
  select: { group: '3.3', critic: 'selector' },
  ablation: { group: '3.4', critic: 'ablation-critic', refine: 'full-set-engineer' },
  draft: { group: '3.5-3.6' },
  review: { group: '3.5-3.6', critic: 'reviewer', refine: 'rebuttal-planner' },
  meta: { group: '3.5-3.6', critic: 'meta-reviewer', refine: 'full-set-engineer' },
}

export const STAGE_ORDER = Object.keys(STAGES) as readonly PaperStageId[]

type A2 = 'claude-code' | 'gemini-3.6-flash'

export interface RoleRow {
  readonly stage: PaperStageId
  readonly side: PaperRoleSide
  readonly a2: A2
}

// Appendix A.2: Claude Code for every coding role and the draft enhancer, Gemini 3.6 Flash for the rest.
export const ROLES: Readonly<Record<PaperRoleId, RoleRow>> = {
  'limitation-extractor': { stage: 'limitations', side: 'candidate', a2: 'gemini-3.6-flash' },
  'limitation-verifier': { stage: 'limitations', side: 'critic', a2: 'gemini-3.6-flash' },
  'idea-generator': { stage: 'seed-ideas', side: 'candidate', a2: 'gemini-3.6-flash' },
  'novelty-checker': { stage: 'seed-ideas', side: 'critic', a2: 'gemini-3.6-flash' },
  'baseline-coder': { stage: 'baseline', side: 'candidate', a2: 'claude-code' },
  'subset-coder': { stage: 'subset', side: 'candidate', a2: 'claude-code' },
  'subset-critic': { stage: 'subset', side: 'critic', a2: 'gemini-3.6-flash' },
  'subset-engineer': { stage: 'subset', side: 'refine', a2: 'claude-code' },
  'full-set-coder': { stage: 'full-set', side: 'candidate', a2: 'claude-code' },
  'full-set-critic': { stage: 'full-set', side: 'critic', a2: 'gemini-3.6-flash' },
  'full-set-engineer': { stage: 'full-set', side: 'refine', a2: 'claude-code' },
  'idea-evolver': { stage: 'evolution', side: 'refine', a2: 'gemini-3.6-flash' },
  selector: { stage: 'select', side: 'critic', a2: 'gemini-3.6-flash' },
  'ablation-coder': { stage: 'ablation', side: 'candidate', a2: 'claude-code' },
  'ablation-critic': { stage: 'ablation', side: 'critic', a2: 'gemini-3.6-flash' },
  'result-comparison': { stage: 'ablation', side: 'critic', a2: 'gemini-3.6-flash' },
  drafter: { stage: 'draft', side: 'candidate', a2: 'gemini-3.6-flash' },
  reviewer: { stage: 'review', side: 'critic', a2: 'gemini-3.6-flash' },
  'rebuttal-planner': { stage: 'review', side: 'refine', a2: 'gemini-3.6-flash' },
  'rebuttal-coder': { stage: 'review', side: 'refine', a2: 'claude-code' },
  enhancer: { stage: 'review', side: 'refine', a2: 'claude-code' },
  'meta-reviewer': { stage: 'meta', side: 'critic', a2: 'gemini-3.6-flash' },
}

// Gemini roles run on OpenCode set to Gemini 3.6 Flash; Mishu has no Gemini agent.
const AGENT_OF_A2: Readonly<Record<A2, AgentId>> = { 'claude-code': 'claude', 'gemini-3.6-flash': 'opencode' }

export function defaultRoleAgents(): Record<PaperRoleId, AgentId> {
  return Object.fromEntries(Object.entries(ROLES).map(([role, row]) => [role, AGENT_OF_A2[row.a2]])) as Record<PaperRoleId, AgentId>
}

export interface LineContext {
  readonly upstream: string
  readonly dir: string
  readonly round?: number | undefined
  readonly task?: string | undefined
  readonly cutoff?: string | undefined
  readonly reviewerNotes?: string | undefined
}

export interface RoleStep {
  readonly role: PaperRoleId
  readonly line: (ctx: LineContext) => string
}

const skill = (ctx: LineContext, name: string) => join(ctx.upstream, 'skills', name)

const roleFile = (file: string) => (ctx: LineContext) =>
  [
    `Read ${join(skill(ctx, 'peer-review-drafting'), 'roles', file)} in full and follow it.`,
    `Run directory: ${ctx.dir}. Round: ${String(ctx.round ?? 0)}.${ctx.task === undefined ? '' : ` Task: ${ctx.task}.`}`,
  ].join(' ')

// The role line each upstream step gets, from the step table in peer-review-drafting/SKILL.md (3964612).
export const ROLE_STEPS: Readonly<Record<string, RoleStep>> = {
  draft: {
    role: 'drafter',
    line: (ctx) => `Read ${join(skill(ctx, 'paper-orchestra'), 'SKILL.md')} in full and follow it for the run directory ${ctx.dir} until ${join(ctx.dir, 'paper', 'main.pdf')} is built.`,
  },
  review: {
    role: 'reviewer',
    line: (ctx) =>
      [
        `Read ${join(skill(ctx, 'scholar-peer'), 'SKILL.md')} in full and follow it for the run directory ${ctx.dir}, round ${String(ctx.round ?? 0)},`,
        `until ${join(ctx.dir, 'rounds', String(ctx.round ?? 0), 'review.json')} is written. Use the venue in ${join(ctx.dir, 'run.json')} (default iclr2025).`,
        ...(ctx.cutoff === undefined ? [] : [`Write ${ctx.cutoff} to cutoff_date.txt at stage 0b.`]),
        ...(ctx.reviewerNotes === undefined ? [] : ['Write the reviewer notes below verbatim to <review>/reviewer_notes.md at stage 0b.', '', ctx.reviewerNotes]),
      ].join(' '),
  },
  plan: { role: 'rebuttal-planner', line: roleFile('rebuttal-planner.md') },
  code: { role: 'rebuttal-coder', line: roleFile('rebuttal-coder.md') },
  enhance: { role: 'enhancer', line: roleFile('enhancer.md') },
  finalize: { role: 'enhancer', line: (ctx) => roleFile('enhancer.md')({ ...ctx, task: 'finalize' }) },
}

export type InvalidOwner =
  | { readonly kind: 'inputs'; readonly files: readonly string[] }
  | { readonly kind: 'role'; readonly step: string; readonly round?: number }
  | { readonly kind: 'none' }

const quoted = /'([^']+)'/g

// Which role wrote the file an `invalid` names. `enhancedRounds` are the rounds whose changes.md exists.
export function invalidOwner(error: string, enhancedRounds: readonly number[]): InvalidOwner {
  if (error.includes('inputs.lock.json')) {
    const list = /\): \[(.*)\]\./.exec(error)?.[1] ?? ''
    return { kind: 'inputs', files: [...list.matchAll(quoted)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])) }
  }
  const inRound = /rounds\/(\d+)\/(review\.json|tasks\.json|final_changes\.md)/.exec(error)
  if (inRound?.[1] !== undefined) {
    const step = inRound[2] === 'review.json' ? 'review' : inRound[2] === 'tasks.json' ? 'plan' : 'finalize'
    return { kind: 'role', step, round: Number(inRound[1]) }
  }
  const enhancer = /the enhancer of round (\d+)/.exec(error)?.[1]
  if (enhancer !== undefined) return { kind: 'role', step: 'enhance', round: Number(enhancer) }
  if (/paper\/main\.(tex|pdf)|manuscript/.test(error)) {
    const last = Math.max(-1, ...enhancedRounds)
    return last < 0 ? { kind: 'role', step: 'draft' } : { kind: 'role', step: 'enhance', round: last }
  }
  return { kind: 'none' }
}
