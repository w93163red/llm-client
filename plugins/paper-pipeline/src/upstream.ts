import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'

// The whole-pipeline skill in the upstream repo. Its scripts/loop.py takes `init <run> --target <file>` and `next <run>`.
export const PIPELINE_SKILL = 'paper-pipeline'
const TIMEOUT_MS = 10 * 60 * 1000

export class UpstreamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpstreamError'
  }
}

const RawNext = z.looseObject({
  step: z.string().min(1),
  pass: z.number().int().positive().optional(),
  round: z.number().int().nonnegative().optional(),
  tasks: z.array(z.string().regex(/^[\w-]+$/)).optional(),
  error: z.string().optional(),
  reason: z.string().optional(),
  scores: z.array(z.number()).optional(),
  cutoff: z.string().optional(),
  reviewer_notes: z.string().optional(),
})

export type NextStep =
  | { readonly kind: 'role'; readonly step: string; readonly pass: number; readonly round?: number; readonly tasks?: readonly string[]; readonly scores?: readonly number[]; readonly cutoff?: string; readonly reviewerNotes?: string }
  | { readonly kind: 'invalid'; readonly pass: number; readonly error: string }
  | { readonly kind: 'ask-authors'; readonly pass: number; readonly round: number; readonly tasks: readonly string[] }
  | { readonly kind: 'done'; readonly pass: number; readonly reason: string; readonly scores: readonly number[] }

export function parseNext(stdout: string): NextStep {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    throw new UpstreamError(`next printed no JSON: ${stdout.trim().slice(0, 400)}`)
  }
  const parsed = RawNext.safeParse(json)
  if (!parsed.success) throw new UpstreamError(`next printed an unexpected step: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  const raw = parsed.data
  const pass = raw.pass ?? 1
  switch (raw.step) {
    case 'invalid':
      return { kind: 'invalid', pass, error: raw.error ?? 'next reported an invalid artifact without saying which' }
    case 'ask_authors':
      if (raw.round === undefined || raw.tasks === undefined) throw new UpstreamError('next returned ask_authors without round and tasks')
      return { kind: 'ask-authors', pass, round: raw.round, tasks: raw.tasks }
    case 'done':
      return { kind: 'done', pass, reason: raw.reason ?? '', scores: raw.scores ?? [] }
    default:
      return {
        kind: 'role',
        step: raw.step,
        pass,
        ...(raw.round === undefined ? {} : { round: raw.round }),
        ...(raw.tasks === undefined ? {} : { tasks: raw.tasks }),
        ...(raw.scores === undefined ? {} : { scores: raw.scores }),
        ...(raw.cutoff === undefined ? {} : { cutoff: raw.cutoff }),
        ...(raw.reviewer_notes === undefined ? {} : { reviewerNotes: raw.reviewer_notes }),
      }
  }
}

export interface Upstream {
  init(upstream: string, dir: string, target: string, venue?: string): Promise<void>
  next(upstream: string, dir: string): Promise<NextStep>
  repin(upstream: string, dir: string, reason: string): Promise<void>
  extend(upstream: string, dir: string, rounds: number, reason: string): Promise<void>
}

interface Ran {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export function loopPath(upstream: string): string {
  return join(upstream, 'skills', PIPELINE_SKILL, 'scripts', 'loop.py')
}

export function pythonUpstream(env: NodeJS.ProcessEnv): Upstream {
  const python = env['MISHU_PYTHON'] ?? 'python3'
  const run = (upstream: string, args: readonly string[]): Promise<Ran> =>
    new Promise((resolve, reject) => {
      execFile(python, [loopPath(upstream), ...args], { env, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') {
          reject(new UpstreamError(`could not run ${python} ${loopPath(upstream)}: ${error.message}`))
          return
        }
        resolve({ code: typeof error?.code === 'number' ? error.code : 0, stdout, stderr })
      })
    })
  const checked = async (upstream: string, args: readonly string[]): Promise<void> => {
    const ran = await run(upstream, args)
    if (ran.code !== 0) throw new UpstreamError(`loop.py ${args[0] ?? ''} exited ${String(ran.code)}: ${(ran.stderr || ran.stdout).trim().slice(-800)}`)
  }
  return {
    init: (upstream, dir, target, venue) => checked(upstream, ['init', dir, '--target', target, ...(venue === undefined ? [] : ['--venue', venue])]),
    async next(upstream, dir) {
      const ran = await run(upstream, ['next', dir])
      if (ran.code !== 0 && ran.code !== 1) throw new UpstreamError(`loop.py next exited ${String(ran.code)}: ${(ran.stderr || ran.stdout).trim().slice(-800)}`)
      return parseNext(ran.stdout)
    },
    repin: (upstream, dir, reason) => checked(upstream, ['repin', dir, '--reason', reason]),
    extend: (upstream, dir, rounds, reason) => checked(upstream, ['extend', dir, '--rounds', String(rounds), '--reason', reason]),
  }
}
