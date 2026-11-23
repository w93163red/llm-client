import { z } from 'zod'
import { PaperGroupId, PaperPassCause, PaperRoleId, PaperRoleSide, PaperRun, PaperStageId } from './paper.ts'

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

export const PaperStatusStage = z.looseObject({
  stage: PaperStageId,
  section: PaperGroupId,
  group: z.string().min(1),
  state: PaperPartState,
  rounds: z.array(PaperStatusRound),
})
export type PaperStatusStage = z.infer<typeof PaperStatusStage>

export const PaperStatusPass = z.looseObject({
  index: z.number().int().nonnegative(),
  cause: PaperPassCause,
  stages: z.array(PaperStatusStage),
})
export type PaperStatusPass = z.infer<typeof PaperStatusPass>

export const PaperAudits = z.looseObject({
  method: z.looseObject({ verdict: z.string(), report: z.string().optional(), rectified: z.boolean().optional() }).optional(),
  score: z
    .looseObject({
      passed: z.boolean(),
      scores: z.array(z.looseObject({ id: z.string(), metric: z.string().optional(), setting: z.string().optional(), paper: z.number().optional(), reruns: z.array(z.number()).optional(), match: z.boolean().optional() })),
    })
    .optional(),
})
export type PaperAudits = z.infer<typeof PaperAudits>

export const PaperStatusExport = z.looseObject({
  pass: z.number().int().nonnegative(),
  paper: z.string(),
  idea: z.string(),
  results: z.string(),
  codebase: z.string(),
  audits: PaperAudits.optional(),
})
export type PaperStatusExport = z.infer<typeof PaperStatusExport>

export const PaperStatusNext = z.looseObject({
  step: z.enum(['run', 'ask_authors', 'invalid', 'done']),
  sessions: z.array(z.string()).optional(),
  session: z.string().optional(),
  kind: z.enum(['artifact', 'inputs', 'budget']).optional(),
  error: z.string().optional(),
  pass: z.number().int().nonnegative().optional(),
  stage: z.string().optional(),
  round: z.number().int().nonnegative().optional(),
  tasks: z.array(z.string()).optional(),
  plan: z.string().optional(),
  reason: z.string().optional(),
  budget: z.string().optional(),
})
export type PaperStatusNext = z.infer<typeof PaperStatusNext>

export const PaperTrajectory = z.looseObject({
  contract: z.string(),
  venue: z.string(),
  budgets: z.record(z.string(), z.number().int().nonnegative()),
  next: PaperStatusNext,
  passes: z.array(PaperStatusPass).min(1),
  export: PaperStatusExport.optional(),
  inputs: z.looseObject({ files: z.number().int().nonnegative(), changed: z.array(z.string()) }),
})
export type PaperTrajectory = z.infer<typeof PaperTrajectory>

export const PaperTrajectoryResponse = z.object({ run: PaperRun, trajectory: PaperTrajectory })
export type PaperTrajectoryResponse = z.infer<typeof PaperTrajectoryResponse>
