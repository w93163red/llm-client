import { z } from 'zod'
import { AgentId } from './agents.ts'
import { AbsolutePath, IsoTime, SessionId } from './session.ts'

export const PaperGroupId = z.string().regex(/^\d+(\.\d+)*$/, 'a section such as 3.2')
export type PaperGroupId = z.infer<typeof PaperGroupId>

export const PaperStageId = z.string().regex(/^[a-z][a-z0-9-]*$/, 'a stage id such as review')
export type PaperStageId = z.infer<typeof PaperStageId>

export const PaperRoleId = z.string().regex(/^[a-z][a-z0-9-]*$/, 'a role id such as reviewer')
export type PaperRoleId = z.infer<typeof PaperRoleId>

export const PaperRoleSide = z.enum(['candidate', 'critic', 'refine'])
export type PaperRoleSide = z.infer<typeof PaperRoleSide>

export const PaperSettings = z.object({
  upstream: AbsolutePath,
  runAgent: AgentId,
  roles: z.record(PaperRoleId, AgentId),
})
export type PaperSettings = z.infer<typeof PaperSettings>

export const PaperSettingsPatch = z.strictObject({
  upstream: AbsolutePath.optional(),
  runAgent: AgentId.optional(),
  roles: z.record(PaperRoleId, AgentId).optional(),
})
export type PaperSettingsPatch = z.infer<typeof PaperSettingsPatch>

export const PaperSettingsResponse = z.object({ settings: PaperSettings })
export type PaperSettingsResponse = z.infer<typeof PaperSettingsResponse>

export const PaperRunId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'lowercase letters, digits and dashes')
export type PaperRunId = z.infer<typeof PaperRunId>

export const PAPER_RUNS_PAGE = '#/page/paper-pipeline/runs'
export const PAPER_DECISION_PART = 'decision'

export function paperRunPage(id: string, part?: typeof PAPER_DECISION_PART): string {
  return `${PAPER_RUNS_PAGE}/${encodeURIComponent(id)}${part === undefined ? '' : `/${part}`}`
}

const TaskId = z.string().regex(/^[\w-]+$/, 'letters, digits, underscores or hyphens')

export const PaperGate = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new-data'), id: z.string(), pass: z.number().int().nonnegative(), round: z.number().int().nonnegative(), taskIds: z.array(TaskId), plan: AbsolutePath }),
  z.object({ kind: z.literal('input-changed'), id: z.string(), files: z.array(z.string()), error: z.string() }),
  z.object({ kind: z.literal('budget'), id: z.string(), reason: z.string(), budget: z.string() }),
  z.object({ kind: z.literal('stalled'), id: z.string(), step: z.string(), sessions: z.array(SessionId), error: z.string().optional() }),
  z.object({ kind: z.literal('problem'), id: z.string(), message: z.string() }),
])
export type PaperGate = z.infer<typeof PaperGate>
export type PaperGateKind = PaperGate['kind']

export const PaperGateAnswer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('new-data'), responses: z.record(TaskId, z.string().trim().min(1)) }),
  z.strictObject({ kind: z.literal('input-changed'), reason: z.string().trim().min(1) }),
  z.strictObject({ kind: z.literal('budget'), by: z.number().int().min(1).max(20), reason: z.string().trim().min(1) }),
  z.strictObject({ kind: z.literal('stalled') }),
  z.strictObject({ kind: z.literal('problem') }),
])
export type PaperGateAnswer = z.infer<typeof PaperGateAnswer>

export const PaperRoleSessionState = z.enum(['working', 'needs-you', 'ended', 'cut'])
export type PaperRoleSessionState = z.infer<typeof PaperRoleSessionState>

export const PaperRoleSession = z.object({
  role: PaperRoleId,
  side: PaperRoleSide,
  agent: AgentId,
  session: SessionId,
  key: z.string(),
  task: z.string().optional(),
  state: PaperRoleSessionState,
  startedAt: IsoTime,
  endedAt: IsoTime.optional(),
  files: z.array(z.string()),
})
export type PaperRoleSession = z.infer<typeof PaperRoleSession>

export const PaperRound = z.object({
  k: z.number().int().nonnegative(),
  score: z.number().optional(),
  sessions: z.array(PaperRoleSession),
})
export type PaperRound = z.infer<typeof PaperRound>

export const PaperStageRun = z.object({ stage: PaperStageId, group: PaperGroupId.optional(), rounds: z.array(PaperRound) })
export type PaperStageRun = z.infer<typeof PaperStageRun>

export const PaperPassCause = z.enum(['start', 'ablation-refine', 'meta-refine'])
export type PaperPassCause = z.infer<typeof PaperPassCause>

export const PaperPass = z.object({ n: z.number().int().nonnegative(), cause: PaperPassCause.optional(), stages: z.array(PaperStageRun) })
export type PaperPass = z.infer<typeof PaperPass>

export const PaperOutputs = z.object({ idea: z.string(), results: z.string(), codebase: z.string() })
export type PaperOutputs = z.infer<typeof PaperOutputs>

export const PaperAudits = z.object({
  method: z.object({ verdict: z.enum(['aligned', 'misaligned']), report: z.string(), rectified: z.boolean() }),
  score: z.object({
    passed: z.boolean(),
    scores: z.array(z.object({ id: z.string(), metric: z.string(), setting: z.string(), paper: z.number(), reruns: z.array(z.number().nullable()), match: z.boolean() })),
  }),
})
export type PaperAudits = z.infer<typeof PaperAudits>

export const PaperExport = PaperOutputs.extend({ pass: z.number().int().nonnegative(), paper: z.string(), audits: PaperAudits.optional() })
export type PaperExport = z.infer<typeof PaperExport>

export const PaperStep = z.object({
  step: z.enum(['run', 'ask_authors', 'invalid', 'done']),
  sessions: z.array(z.string()).optional(),
  round: z.number().int().nonnegative().optional(),
  tasks: z.array(z.string()).optional(),
  kind: z.enum(['artifact', 'inputs', 'budget']).optional(),
  error: z.string().optional(),
  reason: z.string().optional(),
  budget: z.string().optional(),
  export: PaperExport.optional(),
})
export type PaperStep = z.infer<typeof PaperStep>

const brief = z.string().trim().min(1).max(6000).optional()
export const PaperProjectSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('scratch'), brief }),
  z.strictObject({ kind: z.literal('project'), folder: AbsolutePath, brief }),
])
export type PaperProjectSource = z.infer<typeof PaperProjectSource>

export const PaperRunStatus = z.enum(['planning', 'working', 'waiting', 'finished', 'stopped'])
export type PaperRunStatus = z.infer<typeof PaperRunStatus>

export const PaperRun = z.object({
  id: PaperRunId,
  title: z.string(),
  dir: AbsolutePath,
  session: SessionId,
  upstream: AbsolutePath,
  venue: z.string().optional(),
  createdAt: IsoTime,
  source: PaperProjectSource.optional(),
  status: PaperRunStatus,
  step: PaperStep.optional(),
  best: PaperOutputs.optional(),
  passes: z.array(PaperPass),
  gates: z.array(PaperGate),
  chatSessions: z.array(SessionId),
})
export type PaperRun = z.infer<typeof PaperRun>

export const PaperRunsResponse = z.object({ runs: z.array(PaperRun) })
export type PaperRunsResponse = z.infer<typeof PaperRunsResponse>

export const PaperRunResponse = z.object({ run: PaperRun })
export type PaperRunResponse = z.infer<typeof PaperRunResponse>

export const PaperPartState = z.enum(['pending', 'active', 'done', 'invalid'])
export type PaperPartState = z.infer<typeof PaperPartState>

export const PaperOutcome = z.enum(['accept', 'refine', 'engineer', 'reject'])
export type PaperOutcome = z.infer<typeof PaperOutcome>

export const PaperStatusSession = z.looseObject({
  key: z.string(),
  role: PaperRoleId,
  side: PaperRoleSide,
  a2: z.string(),
  task: z.string().optional(),
  artifact: z.string(),
  state: z.enum(['pending', 'done', 'invalid']),
  error: z.string().optional(),
  verdict: z.string().optional(),
  outcome: PaperOutcome.optional(),
  score: z.number().optional(),
  better: z.boolean().optional(),
  note: z.string().optional(),
  scores: z.array(z.number()).optional(),
  count: z.number().int().nonnegative().optional(),
})
export type PaperStatusSession = z.infer<typeof PaperStatusSession>

export const PaperStatusRound = z.looseObject({
  k: z.number().int().nonnegative(),
  state: PaperPartState,
  verdict: z.string().optional(),
  outcome: PaperOutcome.optional(),
  score: z.number().optional(),
  artifacts: z.array(z.string()),
  sessions: z.array(PaperStatusSession),
})
export type PaperStatusRound = z.infer<typeof PaperStatusRound>

export const PaperStatusStage = z.looseObject({ stage: PaperStageId, section: PaperGroupId, group: z.string().min(1), state: PaperPartState, rounds: z.array(PaperStatusRound) })
export type PaperStatusStage = z.infer<typeof PaperStatusStage>

export const PaperStatusPass = z.looseObject({ index: z.number().int().nonnegative(), cause: PaperPassCause, stages: z.array(PaperStatusStage) })
export type PaperStatusPass = z.infer<typeof PaperStatusPass>

export const PaperStatusNext = z.looseObject({
  step: z.enum(['run', 'ask_authors', 'invalid', 'done']),
  sessions: z.array(z.string()).optional(),
  session: z.string().optional(),
  kind: z.enum(['artifact', 'inputs', 'budget']).optional(),
  error: z.string().optional(),
  files: z.array(z.string()).optional(),
  pass: z.number().int().nonnegative().optional(),
  stage: z.string().optional(),
  round: z.number().int().nonnegative().optional(),
  tasks: z.array(z.string()).optional(),
  plan: z.string().optional(),
  dir: z.string().optional(),
  reason: z.string().optional(),
  budget: z.string().optional(),
})
export type PaperStatusNext = z.infer<typeof PaperStatusNext>

export const PaperStatusGate = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new-data'), round: z.number().int().nonnegative(), taskIds: z.array(z.string()) }),
  z.object({ kind: z.literal('input-changed'), files: z.array(z.string()) }),
  z.object({ kind: z.literal('budget'), reason: z.string() }),
])
export type PaperStatusGate = z.infer<typeof PaperStatusGate>

export const PaperTrajectory = z.looseObject({
  contract: z.string(),
  run: z.string(),
  venue: z.string(),
  budgets: z.record(z.string(), z.number().int().nonnegative()),
  budget_log: z.array(z.record(z.string(), z.unknown())),
  next: PaperStatusNext,
  gates: z.array(PaperStatusGate),
  passes: z.array(PaperStatusPass).min(1),
  best: PaperOutputs.optional(),
  export: PaperExport.optional(),
  inputs: z.looseObject({
    files: z.number().int().nonnegative(),
    changed: z.array(z.string()),
    log: z.array(z.object({ utc: z.string(), reason: z.string(), changed: z.array(z.string()) })),
  }),
})
export type PaperTrajectory = z.infer<typeof PaperTrajectory>

export const PaperTrajectoryResponse = z.object({ run: PaperRun, trajectory: PaperTrajectory })
export type PaperTrajectoryResponse = z.infer<typeof PaperTrajectoryResponse>

export const PaperUploadId = z.string().regex(/^[0-9a-f]{32}$/, 'an upload id')
export type PaperUploadId = z.infer<typeof PaperUploadId>

export const PaperUploadResponse = z.object({ upload: PaperUploadId, bytes: z.number().int().positive() })
export type PaperUploadResponse = z.infer<typeof PaperUploadResponse>

export const PaperTarget = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('upload'), upload: PaperUploadId, name: z.string().trim().min(1).max(200).optional() }),
  z.strictObject({ kind: z.literal('arxiv'), id: z.string().regex(/^(\d{4}\.\d{4,5}|[a-z-]+(\.[A-Z]{2})?\/\d{7})(v\d+)?$/, 'an arXiv id such as 2609.19644') }),
  z.strictObject({ kind: z.literal('url'), url: z.url({ protocol: /^https?$/ }) }),
])
export type PaperTarget = z.infer<typeof PaperTarget>

const runFields = {
  title: z.string().trim().min(1).max(120).optional(),
  venue: z.string().regex(/^[a-z0-9]{1,40}$/, 'a venue id such as iclr2025').optional(),
}
export const CreatePaperRunRequest = z.union([
  z.strictObject({
    ...runFields,
    target: PaperTarget,
    budgets: z.record(z.string().regex(/^[a-z_]{1,40}$/, 'a budget name such as seed_ideas'), z.number().int().min(0).max(1000)).optional(),
  }),
  z.strictObject({ ...runFields, source: PaperProjectSource }),
])
export type CreatePaperRunRequest = z.infer<typeof CreatePaperRunRequest>
