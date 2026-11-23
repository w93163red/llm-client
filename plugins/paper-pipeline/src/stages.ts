import type { AgentId, PaperGroupId, PaperRoleId, PaperStageId } from '@mishu/protocol'

export interface StageSection {
  readonly id: PaperStageId
  readonly section: PaperGroupId
}

export const DEFAULT_STAGE_TABLE: readonly StageSection[] = [
  { id: 'limitations', section: '3.1' },
  { id: 'seed-ideas', section: '3.1' },
  { id: 'baseline', section: '3.2' },
  { id: 'subset', section: '3.2' },
  { id: 'full-set', section: '3.2' },
  { id: 'spec-filter', section: '3.2' },
  { id: 'evolution', section: '3.3' },
  { id: 'select', section: '3.3' },
  { id: 'ablation', section: '3.4' },
  { id: 'draft', section: '3.5' },
  { id: 'review', section: '3.5' },
  { id: 'meta', section: '3.6' },
  { id: 'method-audit', section: '3.6' },
  { id: 'score-audit', section: '3.6' },
]

export const STAGE_ORDER: readonly PaperStageId[] = DEFAULT_STAGE_TABLE.map((stage) => stage.id)

type A2 = 'claude-code' | 'gemini-3.6-flash'

export interface RoleRow {
  readonly stage: PaperStageId
  readonly a2: A2
}

export const ROLES: Readonly<Record<PaperRoleId, RoleRow>> = {
  'limitation-extractor': { stage: 'limitations', a2: 'gemini-3.6-flash' },
  'limitation-verifier': { stage: 'limitations', a2: 'gemini-3.6-flash' },
  'initial-idea-generator': { stage: 'seed-ideas', a2: 'gemini-3.6-flash' },
  'idea-generator': { stage: 'seed-ideas', a2: 'gemini-3.6-flash' },
  'novelty-checker': { stage: 'seed-ideas', a2: 'gemini-3.6-flash' },
  'baseline-coder': { stage: 'baseline', a2: 'claude-code' },
  'subset-coder': { stage: 'subset', a2: 'claude-code' },
  'subset-critic': { stage: 'subset', a2: 'gemini-3.6-flash' },
  'subset-engineer': { stage: 'subset', a2: 'claude-code' },
  'full-set-coder': { stage: 'full-set', a2: 'claude-code' },
  'full-set-critic': { stage: 'full-set', a2: 'gemini-3.6-flash' },
  'full-set-engineer': { stage: 'full-set', a2: 'claude-code' },
  'spec-checker': { stage: 'spec-filter', a2: 'claude-code' },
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
  'method-auditor': { stage: 'method-audit', a2: 'claude-code' },
  'method-writer': { stage: 'method-audit', a2: 'gemini-3.6-flash' },
  'score-extractor': { stage: 'score-audit', a2: 'gemini-3.6-flash' },
  'score-reproducer': { stage: 'score-audit', a2: 'claude-code' },
}

const AGENT_OF_A2: Readonly<Record<A2, AgentId>> = { 'claude-code': 'claude', 'gemini-3.6-flash': 'opencode' }

export const agentOfA2 = (a2: string): AgentId | undefined => (a2 === 'claude-code' || a2 === 'gemini-3.6-flash' ? AGENT_OF_A2[a2] : undefined)

export function defaultRoleAgents(): Record<PaperRoleId, AgentId> {
  return Object.fromEntries(Object.entries(ROLES).map(([role, row]) => [role, AGENT_OF_A2[row.a2]]))
}
