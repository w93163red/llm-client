import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const STAGES_CLONE = join(homedir(), '.worktrees', 'paper-auto-research-stages')
export const CANNED_RUN = 'skills/research-pipeline/scripts/canned_run.py'

export class PaperUpstreamMissing extends Error {
  constructor(path: string) {
    super(`no paper-auto-research stages clone with ${CANNED_RUN} committed at ${path}. Create it as the worktree of the mishu-stages branch at ${STAGES_CLONE}, or set MISHU_PAPER_UPSTREAM to a checkout that has it.`)
    this.name = 'PaperUpstreamMissing'
  }
}

export function paperUpstream(env: NodeJS.ProcessEnv = process.env): string {
  const path = env['MISHU_PAPER_UPSTREAM'] ?? STAGES_CLONE
  const found = spawnSync('git', ['-C', path, 'cat-file', '-e', `HEAD:${CANNED_RUN}`], { stdio: 'ignore' })
  if (found.status !== 0) throw new PaperUpstreamMissing(path)
  return path
}

if (import.meta.main) {
  try {
    console.log(paperUpstream())
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
}
