import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseNext, pythonUpstream, UpstreamError } from '../src/upstream.ts'

const FIXTURES = join(import.meta.dirname, 'fixtures')
const FIXTURE = join(FIXTURES, 'upstream')
const SCRATCH = join(import.meta.dirname, '..', '..', '..', '.scratch')
let dir = ''

const captured = (name: string) => readFile(join(FIXTURES, 'next', `${name}.json`), 'utf8')

beforeEach(async () => {
  await mkdir(SCRATCH, { recursive: true })
  dir = await realpath(await mkdtemp(join(SCRATCH, 'paper-upstream-')))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('parseNext, on steps the research-pipeline skeleton printed', () => {
  it('reads a run step with its sessions and their prompts', async () => {
    const step = parseNext(await captured('run'))
    expect(step.step === 'run' ? step.sessions.map((s) => [s.key, s.side, s.prompt.startsWith('Read `/upstream/skills/research-pipeline/roles/limitation-extractor.md`')]) : step).toEqual([
      ['p0/limitations/r0/limitation-extractor', 'candidate', true],
    ])
    const parallel = parseNext(await captured('run-parallel'))
    expect(parallel.step === 'run' ? parallel.sessions.length : 0).toBeGreaterThan(1)
  })

  it('reads ask_authors, an invalid artifact with its session, and a done that names its budget', async () => {
    expect(parseNext(await captured('ask-authors'))).toMatchObject({ step: 'ask_authors', stage: 'review', tasks: ['t2'], dir: expect.stringMatching(/author_responses$/) as unknown })
    expect(parseNext(await captured('invalid-artifact'))).toMatchObject({ step: 'invalid', kind: 'artifact', session: { key: 'p0/limitations/r0/limitation-verifier' } })
    expect(parseNext(await captured('done-budget'))).toMatchObject({ step: 'done', reason: 'budget-spent', budget: 'meta_refinements', passes: ['start', 'meta-refine'] })
  })

  it('refuses output outside the contract', () => {
    expect(() => parseNext('Traceback (most recent call last)')).toThrow('next printed no JSON: Traceback (most recent call last)')
    expect(() => parseNext('{"step": "draft"}')).toThrow(UpstreamError)
    expect(() => parseNext('{"contract": "research-pipeline/2", "step": "done", "reason": "accepted", "passes": ["start"]}')).toThrow('next printed a step outside research-pipeline/1: contract')
    expect(() => parseNext('{"contract": "research-pipeline/1", "step": "ask_authors", "passes": ["start"], "pass": 0, "stage": "review", "round": 0, "tasks": ["../x"], "plan": "p", "dir": "d"}')).toThrow('tasks.0')
  })
})

describe('pythonUpstream', () => {
  const upstream = pythonUpstream(process.env)

  it('runs init with the target and the venue, then next in the run directory', async () => {
    const target = join(dir, 'paper.pdf')
    await writeFile(target, '%PDF-1.4 x\n')
    const run = join(dir, 'run')

    await upstream.init(FIXTURE, run, target, 'icse2027')

    expect(await readFile(join(run, 'target', 'paper.pdf'), 'utf8')).toBe('%PDF-1.4 x\n')
    expect(JSON.parse(await readFile(join(run, 'run.json'), 'utf8'))).toEqual({ venue: 'icse2027' })
    expect(await upstream.next(FIXTURE, run)).toMatchObject({ contract: 'research-pipeline/1', step: 'done', reason: 'accepted' })
  })

  it('takes exit 1 with an invalid step as a step, and any other failure as an error', async () => {
    const run = join(dir, 'run')
    await mkdir(run)
    const invalid = { contract: 'research-pipeline/1', step: 'invalid', kind: 'budget', error: 'run.json: budgets differ', passes: ['start'] }
    await writeFile(join(run, 'next.json'), JSON.stringify({ step: invalid, exit: 1 }))
    expect(await upstream.next(FIXTURE, run)).toEqual(invalid)

    await writeFile(join(run, 'next.json'), JSON.stringify({ stdout: 'boom', exit: 2 }))
    await expect(upstream.next(FIXTURE, run)).rejects.toThrow('pipeline.py next exited 2: boom')

    await writeFile(join(run, 'run.json'), '{}')
    await expect(upstream.init(FIXTURE, run, join(dir, 'paper.pdf'))).rejects.toThrow(`pipeline.py init exited 1: ${run}/run.json exists`)
    await expect(upstream.next(join(dir, 'nowhere'), run)).rejects.toThrow('pipeline.py next exited 2')
  })

  it('passes repin and extend through with the budget and the reasons', async () => {
    const run = join(dir, 'run')
    await mkdir(run)

    await upstream.repin(FIXTURE, run, 'reran it')
    await upstream.extend(FIXTURE, run, 'meta_refinements', 2, 'two more')

    expect(await readFile(join(run, 'repin.log'), 'utf8')).toBe('--reason reran it')
    expect(await readFile(join(run, 'extend.log'), 'utf8')).toBe('--budget meta_refinements --by 2 --reason two more')
  })

  it('reads the role table describe prints', async () => {
    const described = await upstream.describe(FIXTURE)
    expect(described.roles.find((r) => r.id === 'reviewer')).toEqual({ id: 'reviewer', stage: 'review', a2: 'gemini-3.6-flash' })
  })

  it('leaves no byte code in the upstream checkout, also from the scripts pipeline.py starts', async () => {
    const scripts = join(dir, 'skills', 'research-pipeline', 'scripts')
    await mkdir(scripts, { recursive: true })
    await cp(join(FIXTURES, 'describe.json'), join(dir, 'describe.json'))
    await writeFile(join(scripts, 'helper.py'), 'VALUE = 1\n')
    await writeFile(join(scripts, 'pipeline.py'), [
      'import subprocess, sys',
      'from pathlib import Path',
      'here = Path(__file__).resolve().parent',
      'subprocess.run([sys.executable, "-c", "import helper"], cwd=here, check=True)',
      'print((here.parents[2] / "describe.json").read_text())',
    ].join('\n'))
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'PYTHONDONTWRITEBYTECODE'))

    await pythonUpstream(env).describe(dir)

    expect(existsSync(join(scripts, '__pycache__'))).toBe(false)
  })

  it('names the interpreter when it cannot run at all', async () => {
    await expect(pythonUpstream({ ...process.env, MISHU_PYTHON: join(dir, 'no-python') }).next(FIXTURE, dir)).rejects.toThrow(`could not run ${join(dir, 'no-python')}`)
  })
})
