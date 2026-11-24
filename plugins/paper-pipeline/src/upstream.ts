import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { PaperExport, PaperGroupId, PaperOutputs, PaperPassCause, PaperRoleId, PaperRoleSide, PaperStageId, PaperTrajectory } from '@mishu/protocol'
import { z } from 'zod'

export const PIPELINE_SKILL = 'research-pipeline'
export const CONTRACT = 'research-pipeline/1'
const TIMEOUT_MS = 10 * 60 * 1000
const NEXT_EXIT_OK = 0
const NEXT_EXIT_INVALID_STEP = 1

export class UpstreamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpstreamError'
  }
}

export const SESSION_KEY = /^p(\d+)\/([a-z-]+)\/r(\d+)\/([a-z-]+)(?:\/([\w-]+))?$/

export const UpstreamSession = z.object({
  key: z.string().regex(SESSION_KEY),
  pass: z.number().int().nonnegative(),
  stage: PaperStageId,
  section: PaperGroupId,
  round: z.number().int().nonnegative(),
  role: PaperRoleId,
  side: PaperRoleSide,
  task: z.string().regex(/^[\w-]+$/).optional(),
  artifact: z.string(),
  inputs: z.array(z.string()),
  prompt: z.string().min(1),
})
export type UpstreamSession = z.infer<typeof UpstreamSession>

const common = {
  contract: z.literal(CONTRACT),
  passes: z.array(PaperPassCause).min(1),
  best: PaperOutputs.optional(),
}

export const NextStep = z.discriminatedUnion('step', [
  z.object({ ...common, step: z.literal('run'), sessions: z.array(UpstreamSession).min(1) }),
  z.object({
    ...common,
    step: z.literal('ask_authors'),
    pass: z.number().int().nonnegative(),
    stage: z.literal('review'),
    round: z.number().int().nonnegative(),
    tasks: z.array(z.string().regex(/^[\w-]+$/)).min(1),
    plan: z.string(),
    dir: z.string(),
  }),
  z.object({
    ...common,
    step: z.literal('invalid'),
    kind: z.enum(['artifact', 'inputs', 'budget']),
    error: z.string().min(1),
    session: UpstreamSession.optional(),
    files: z.array(z.string()).optional(),
  }),
  z.object({
    ...common,
    step: z.literal('done'),
    reason: z.enum(['accepted', 'refinement-lost', 'budget-spent', 'no-good-idea']),
    budget: z.string().optional(),
    export: PaperExport.optional(),
  }),
])
export type NextStep = z.infer<typeof NextStep>

function jsonOf(stdout: string, command: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch {
    throw new UpstreamError(`${command} printed no JSON: ${stdout.trim().slice(0, 400)}`)
  }
}

const issuesOf = (error: z.ZodError): string => error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')

export function parseNext(stdout: string): NextStep {
  const parsed = NextStep.safeParse(jsonOf(stdout, 'next'))
  if (!parsed.success) throw new UpstreamError(`next printed a step outside ${CONTRACT}: ${issuesOf(parsed.error)}`)
  return parsed.data
}

export const Described = z.looseObject({
  contract: z.literal(CONTRACT),
  stages: z.array(z.looseObject({ id: PaperStageId, section: PaperGroupId })),
  roles: z.array(z.looseObject({ id: PaperRoleId, stage: PaperStageId, a2: z.string() })),
})
export type Described = z.infer<typeof Described>

export interface Upstream {
  describe(upstream: string): Promise<Described>
  init(upstream: string, dir: string, target: string, venue?: string, budgets?: Readonly<Record<string, number>>): Promise<void>
  next(upstream: string, dir: string): Promise<NextStep>
  status(upstream: string, dir: string): Promise<PaperTrajectory>
  repin(upstream: string, dir: string, reason: string): Promise<void>
  extend(upstream: string, dir: string, budget: string, by: number, reason: string): Promise<void>
}

interface Ran {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export function pipelinePath(upstream: string): string {
  return join(upstream, 'skills', PIPELINE_SKILL, 'scripts', 'pipeline.py')
}

export function pythonUpstream(env: NodeJS.ProcessEnv): Upstream {
  const python = env['MISHU_PYTHON'] ?? 'python3'
  const run = (upstream: string, args: readonly string[]): Promise<Ran> =>
    new Promise((resolve, reject) => {
      execFile(python, [pipelinePath(upstream), ...args], { env: { ...env, PYTHONDONTWRITEBYTECODE: '1' }, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') {
          reject(new UpstreamError(`could not run ${python} ${pipelinePath(upstream)}: ${error.message}`))
          return
        }
        resolve({ code: typeof error?.code === 'number' ? error.code : 0, stdout, stderr })
      })
    })
  const failed = (ran: Ran, command: string) => new UpstreamError(`pipeline.py ${command} exited ${String(ran.code)}: ${(ran.stderr || ran.stdout).trim().slice(-800)}`)
  const checked = async (upstream: string, args: readonly string[]): Promise<void> => {
    const ran = await run(upstream, args)
    if (ran.code !== 0) throw failed(ran, args[0] ?? '')
  }
  return {
    async describe(upstream) {
      const ran = await run(upstream, ['describe'])
      if (ran.code !== 0) throw failed(ran, 'describe')
      const parsed = Described.safeParse(jsonOf(ran.stdout, 'describe'))
      if (!parsed.success) throw new UpstreamError(`describe printed no ${CONTRACT} role table: ${issuesOf(parsed.error)}`)
      return parsed.data
    },
    init: (upstream, dir, target, venue, budgets = {}) =>
      checked(upstream, ['init', dir, '--target', target, ...(venue === undefined ? [] : ['--venue', venue]), ...Object.entries(budgets).flatMap(([name, value]) => ['--budget', `${name}=${String(value)}`])]),
    async next(upstream, dir) {
      const ran = await run(upstream, ['next', dir])
      if (ran.code !== NEXT_EXIT_OK && ran.code !== NEXT_EXIT_INVALID_STEP) throw failed(ran, 'next')
      return parseNext(ran.stdout)
    },
    async status(upstream, dir) {
      const ran = await run(upstream, ['status', dir])
      if (ran.code !== 0) throw failed(ran, 'status')
      const parsed = PaperTrajectory.safeParse(jsonOf(ran.stdout, 'status'))
      if (!parsed.success) throw new UpstreamError(`status printed no ${CONTRACT} trajectory: ${issuesOf(parsed.error)}`)
      return parsed.data
    },
    repin: (upstream, dir, reason) => checked(upstream, ['repin', dir, '--reason', reason]),
    extend: (upstream, dir, budget, by, reason) => checked(upstream, ['extend', dir, '--budget', budget, '--by', String(by), '--reason', reason]),
  }
}
