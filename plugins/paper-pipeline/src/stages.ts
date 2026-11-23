import type { AgentId, PaperGroupId, PaperRoleId, PaperStageId } from '@mishu/protocol'

export interface StageRow {
  readonly group: PaperGroupId
  readonly critic?: PaperRoleId
  readonly refine?: PaperRoleId
}

// The paper's Table 1, in the order a run takes it. A run always starts at 'limitations'.
export const STAGES: Readonly<Partial<Record<PaperStageId, StageRow>>> = {
  limitations: { group: '3.1', critic: 'limitation-verifier', refine: 'limitation-extractor' },
  'seed-ideas': { group: '3.1', critic: 'novelty-checker', refine: 'idea-generator' },
  baseline: { group: '3.2' },
  subset: { group: '3.2', critic: 'subset-critic', refine: 'subset-engineer' },
  'full-set': { group: '3.2', critic: 'full-set-critic', refine: 'full-set-engineer' },
  evolution: { group: '3.3', refine: 'idea-evolver' },
  select: { group: '3.3', critic: 'selector' },
  ablation: { group: '3.4', critic: 'ablation-critic', refine: 'full-set-engineer' },
  draft: { group: '3.5' },
  review: { group: '3.5', critic: 'reviewer', refine: 'rebuttal-planner' },
  meta: { group: '3.6', critic: 'meta-reviewer', refine: 'full-set-engineer' },
}

export const STAGE_ORDER: readonly PaperStageId[] = Object.keys(STAGES)

export interface StageSection {
  readonly id: PaperStageId
  readonly section: PaperGroupId
}

// Table 1 as Mishu knows it, for an upstream whose `describe` has not answered yet.
export const DEFAULT_STAGE_TABLE: readonly StageSection[] = Object.entries(STAGES).flatMap(([id, row]) => (row === undefined ? [] : [{ id, section: row.group }]))

type A2 = 'claude-code' | 'gemini-3.6-flash'

export interface RoleRow {
  readonly stage: PaperStageId
  readonly a2: A2
}

// Appendix A.2: Claude Code for every coding role and the draft enhancer, Gemini 3.6 Flash for the rest.
// It matches `pipeline.py describe`.
export const ROLES: Readonly<Record<PaperRoleId, RoleRow>> = {
  'limitation-extractor': { stage: 'limitations', a2: 'gemini-3.6-flash' },
  'limitation-verifier': { stage: 'limitations', a2: 'gemini-3.6-flash' },
  'idea-generator': { stage: 'seed-ideas', a2: 'gemini-3.6-flash' },
  'novelty-checker': { stage: 'seed-ideas', a2: 'gemini-3.6-flash' },
  'baseline-coder': { stage: 'baseline', a2: 'claude-code' },
  'subset-coder': { stage: 'subset', a2: 'claude-code' },
  'subset-critic': { stage: 'subset', a2: 'gemini-3.6-flash' },
  'subset-engineer': { stage: 'subset', a2: 'claude-code' },
  'full-set-coder': { stage: 'full-set', a2: 'claude-code' },
  'full-set-critic': { stage: 'full-set', a2: 'gemini-3.6-flash' },
  'full-set-engineer': { stage: 'full-set', a2: 'claude-code' },
  'idea-evolver': { stage: 'evolution', a2: 'gemini-3.6-flash' },
  selector: { stage: 'select', a2: 'gemini-3.6-flash' },
  'ablation-planner': { stage: 'ablation', a2: 'gemini-3.6-flash' },
  'ablation-coder': { stage: 'ablation', a2: 'claude-code' },
  'ablation-critic': { stage: 'ablation', a2: 'gemini-3.6-flash' },
  'result-comparison': { stage: 'ablation', a2: 'gemini-3.6-flash' },
  drafter: { stage: 'draft', a2: 'gemini-3.6-flash' },
  reviewer: { stage: 'review', a2: 'gemini-3.6-flash' },
  'rebuttal-planner': { stage: 'review', a2: 'gemini-3.6-flash' },
  'rebuttal-coder': { stage: 'review', a2: 'claude-code' },
  enhancer: { stage: 'review', a2: 'claude-code' },
  'meta-reviewer': { stage: 'meta', a2: 'gemini-3.6-flash' },
}

// Gemini roles run on OpenCode set to Gemini 3.6 Flash; Mishu has no Gemini agent.
const AGENT_OF_A2: Readonly<Record<A2, AgentId>> = { 'claude-code': 'claude', 'gemini-3.6-flash': 'opencode' }

export const agentOfA2 = (a2: string): AgentId | undefined => (a2 === 'claude-code' || a2 === 'gemini-3.6-flash' ? AGENT_OF_A2[a2] : undefined)

export function defaultRoleAgents(): Record<PaperRoleId, AgentId> {
  return Object.fromEntries(Object.entries(ROLES).map(([role, row]) => [role, AGENT_OF_A2[row.a2]]))
}
