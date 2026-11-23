import { z } from 'zod'
import { AgentId } from './agents.ts'
import { AbsolutePath, IsoTime, SessionId } from './session.ts'

// Stages and their sections come from the upstream's `pipeline.py describe`, like the roles.
export const PaperGroupId = z.string().regex(/^\d+(\.\d+)*$/, 'a section such as 3.2')
export type PaperGroupId = z.infer<typeof PaperGroupId>

export const PaperStageId = z.string().regex(/^[a-z][a-z0-9-]*$/, 'a stage id such as review')
export type PaperStageId = z.infer<typeof PaperStageId>

// Roles come from the upstream's `pipeline.py describe`, so a new upstream role needs no Mishu change.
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

const TaskId = z.string().regex(/^[\w-]+$/, 'letters, digits, underscores or hyphens')

export const PaperGate = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new-data'), id: z.string(), pass: z.number().int().nonnegative(), round: z.number().int().nonnegative(), taskIds: z.array(TaskId), plan: AbsolutePath }),
  z.object({ kind: z.literal('input-changed'), id: z.string(), files: z.array(z.string()), error: z.string() }),
  z.object({ kind: z.literal('budget'), id: z.string(), reason: z.string(), budget: z.string() }),
  z.object({ kind: z.literal('stalled'), id: z.string(), step: z.string(), sessions: z.array(SessionId) }),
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

export const PaperExport = PaperOutputs.extend({ pass: z.number().int().nonnegative(), paper: z.string() })
export type PaperExport = z.infer<typeof PaperExport>

// The last `next` step: the session keys of a run step, or the fields of ask_authors, invalid and done.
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

export const PaperRunStatus = z.enum(['working', 'waiting', 'finished', 'stopped'])
export type PaperRunStatus = z.infer<typeof PaperRunStatus>

export const PaperRun = z.object({
  id: PaperRunId,
  title: z.string(),
  dir: AbsolutePath,
  session: SessionId,
  upstream: AbsolutePath,
  venue: z.string().optional(),
  createdAt: IsoTime,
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

export const CreatePaperRunRequest = z.strictObject({
  target: PaperTarget,
  title: z.string().trim().min(1).max(120).optional(),
  venue: z.string().regex(/^[a-z0-9]{1,40}$/, 'a venue id such as iclr2025').optional(),
})
export type CreatePaperRunRequest = z.infer<typeof CreatePaperRunRequest>
