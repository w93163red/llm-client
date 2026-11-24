import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = join(import.meta.dirname, '..', 'scripts', 'verify', 'paper-upstream.ts')
const CANNED = 'skills/research-pipeline/scripts/canned_run.py'

let home: string

beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'mishu-upstream-')) })
afterEach(() => { rmSync(home, { recursive: true, force: true }) })

function resolve(env: Record<string, string> = {}) {
  const inherited = { ...process.env }
  Reflect.deleteProperty(inherited, 'MISHU_PAPER_UPSTREAM')
  const result = spawnSync('node', [script], { encoding: 'utf8', env: { ...inherited, HOME: home, ...env } })
  return { out: result.stdout.trim(), err: result.stderr.trim(), status: result.status }
}

function repo(path: string, files: Record<string, string>, commit = true): string {
  mkdirSync(path, { recursive: true })
  const git = (...args: string[]) => spawnSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
  git('init', '-q')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), text)
  }
  if (commit) {
    git('add', '-A')
    git('commit', '-q', '-m', 'x')
  }
  return path
}

describe('the upstream every verify script defaults to', () => {
  const stages = () => join(home, '.worktrees', 'paper-auto-research-stages')

  it('is the stages clone under the home folder', () => {
    repo(stages(), { [CANNED]: '' })

    expect(resolve()).toMatchObject({ out: stages(), status: 0 })
  })

  it('is never the working checkout in code/, even when that one has the pipeline', () => {
    repo(join(home, 'code', 'paper-auto-research'), { [CANNED]: '' })

    const { out, err, status } = resolve()

    expect([out, status]).toEqual(['', 2])
    expect(err).toBe(`no paper-auto-research stages clone with ${CANNED} committed at ${stages()}. Create it as the worktree of the mishu-stages branch at ${stages()}, or set MISHU_PAPER_UPSTREAM to a checkout that has it.`)
  })

  it('fails when the file is in the folder but not committed, since every consumer clones the commit', () => {
    repo(stages(), { [CANNED]: '' }, false)

    expect(resolve().status).toBe(2)
  })

  it('takes the checkout MISHU_PAPER_UPSTREAM names', () => {
    const other = repo(join(home, 'elsewhere'), { [CANNED]: '' })

    expect(resolve({ MISHU_PAPER_UPSTREAM: other })).toMatchObject({ out: other, status: 0 })
  })

  it('does not fall back to the stages clone when MISHU_PAPER_UPSTREAM names a folder without the pipeline', () => {
    repo(stages(), { [CANNED]: '' })

    expect(resolve({ MISHU_PAPER_UPSTREAM: join(home, 'nowhere') }).status).toBe(2)
  })
})
