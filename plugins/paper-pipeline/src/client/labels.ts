import type { AgentId } from '@mishu/protocol'

export const AGENT_NAMES: Readonly<Record<AgentId, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  dsh: 'DeepSeek Harness',
  pi: 'Pi',
  fake: 'Fake agent',
}

export const GROUP_TITLES: Readonly<Record<string, string>> = {
  '3.1': 'Generating novel seed ideas',
  '3.2': 'Evaluating ideas',
  '3.3': 'Refining ideas',
  '3.4': 'Ablation studies',
  '3.5-3.6': 'Drafting and meta-reviewing',
}

export interface StageLabel {
  readonly title: string
  readonly one?: string
  readonly many?: string
  readonly budget?: string
}

export const STAGE_LABELS: Readonly<Record<string, StageLabel>> = {
  limitations: { title: 'Finding limitations', one: 'limitation', many: 'limitations', budget: 'limitation_rounds' },
  'seed-ideas': { title: 'Seed idea generation', one: 'idea', many: 'ideas', budget: 'seed_ideas' },
  baseline: { title: 'Reproduce baseline on subset' },
  subset: { title: 'Idea experiment on subset', one: 'idea', many: 'ideas', budget: 'engineering_rounds' },
  'full-set': { title: 'Idea experiment on full-set', one: 'idea', many: 'ideas', budget: 'engineering_rounds' },
  'spec-filter': { title: 'Specification filter', one: 'idea', many: 'ideas' },
  evolution: { title: 'Idea evolution', one: 'idea', many: 'ideas', budget: 'evolution_rounds' },
  select: { title: 'Select best idea' },
  ablation: { title: 'Ablation study', one: 'ablation', many: 'ablations', budget: 'ablation_refinements' },
  draft: { title: 'Initial drafting' },
  review: { title: 'Peer-review', one: 'task', many: 'tasks', budget: 'peer_review_rounds' },
  meta: { title: 'Meta-review', budget: 'meta_refinements' },
  'method-audit': { title: 'Method audit' },
  'score-audit': { title: 'Score audit', one: 'score', many: 'scores', budget: 'score_reruns' },
}

export const ROLE_LABELS: Readonly<Record<string, { readonly stage: string; readonly short: string }>> = {
  'limitation-extractor': { stage: 'limitations', short: 'Extractor' },
  'limitation-verifier': { stage: 'limitations', short: 'Verifier' },
  'initial-idea-generator': { stage: 'seed-ideas', short: 'Initial idea generator' },
  'idea-generator': { stage: 'seed-ideas', short: 'Generator' },
  'novelty-checker': { stage: 'seed-ideas', short: 'Novelty checker' },
  'baseline-coder': { stage: 'baseline', short: 'Coder' },
  'subset-coder': { stage: 'subset', short: 'Coder' },
  'subset-critic': { stage: 'subset', short: 'Critic' },
  'subset-engineer': { stage: 'subset', short: 'Engineer' },
  'full-set-coder': { stage: 'full-set', short: 'Coder' },
  'full-set-critic': { stage: 'full-set', short: 'Critic' },
  'full-set-engineer': { stage: 'full-set', short: 'Full-set engineer' },
  'spec-checker': { stage: 'spec-filter', short: 'Spec checker' },
  'idea-evolver': { stage: 'evolution', short: 'Evolver' },
  selector: { stage: 'select', short: 'Selector' },
  'ablation-planner': { stage: 'ablation', short: 'Ablation planner' },
  'ablation-coder': { stage: 'ablation', short: 'Coder' },
  'ablation-critic': { stage: 'ablation', short: 'Ablation critic' },
  'result-comparison': { stage: 'ablation', short: 'Result comparison' },
  drafter: { stage: 'draft', short: 'Drafter' },
  reviewer: { stage: 'review', short: 'Reviewer' },
  'rebuttal-planner': { stage: 'review', short: 'Rebuttal planner' },
  'rebuttal-coder': { stage: 'review', short: 'Rebuttal coder' },
  enhancer: { stage: 'review', short: 'Enhancer' },
  'meta-reviewer': { stage: 'meta', short: 'Meta-reviewer' },
  'method-auditor': { stage: 'method-audit', short: 'Method auditor' },
  'method-writer': { stage: 'method-audit', short: 'Method writer' },
  'score-extractor': { stage: 'score-audit', short: 'Score extractor' },
  'score-reproducer': { stage: 'score-audit', short: 'Score reproducer' },
}

const sentence = (id: string): string => {
  const words = id.replace(/-/g, ' ')
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

export const capitalize = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

export const roleLabel = (role: string): string => ROLE_LABELS[role]?.short ?? sentence(role)

export const stageTitle = (stage: string): string => STAGE_LABELS[stage]?.title ?? sentence(stage)

export const groupTitle = (group: string): string => GROUP_TITLES[group] ?? `Section ${group}`

export const groupNumber = (group: string): string => group.split('-').join(', ')

export const agentName = (agent: AgentId): string => AGENT_NAMES[agent]

export const OUTCOME_WORDS = { accept: 'Accept', refine: 'Refine', engineer: 'Engineer', reject: 'Reject' } as const

export const PASS_CAUSES = {
  start: 'From the start',
  'ablation-refine': "Started by the ablation critic's refinement",
  'meta-refine': "Started by the meta-reviewer's refinement",
} as const
