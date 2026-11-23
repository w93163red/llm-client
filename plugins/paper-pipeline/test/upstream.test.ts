import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseNext, pythonUpstream, UpstreamError } from '../src/upstream.ts'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'upstream')
const SCRATCH = join(import.meta.dirname, '..', '..', '..', '.scratch')
let dir = ''

beforeEach(async () => {
  await mkdir(SCRATCH, { recursive: true })
  dir = await realpath(await mkdtemp(join(SCRATCH, 'paper-upstream-')))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('parseNext', () => {
  it('reads the steps of the peer-review-drafting contract', () => {
    expect(parseNext('{"step": "draft", "last_write_utc": "2026-11-23T19:31:53Z"}')).toEqual({ kind: 'role', step: 'draft', pass: 1 })
    expect(parseNext('{"step": "review", "round": 1, "scores": [5], "cutoff": "2026-10-31"}')).toEqual({ kind: 'role', step: 'review', pass: 1, round: 1, scores: [5], cutoff: '2026-10-31' })
    expect(parseNext('{"step": "code", "round": 0, "tasks": ["t1", "t2"]}')).toEqual({ kind: 'role', step: 'code', pass: 1, round: 0, tasks: ['t1', 't2'] })
    expect(parseNext('{"step": "ask_authors", "round": 0, "tasks": ["n1"]}')).toEqual({ kind: 'ask-authors', pass: 1, round: 0, tasks: ['n1'] })
    expect(parseNext('{"step": "invalid", "error": "x: bad"}')).toEqual({ kind: 'invalid', pass: 1, error: 'x: bad' })
    expect(parseNext('{"step": "done", "reason": "accepted", "scores": [5, 8]}')).toEqual({ kind: 'done', pass: 1, reason: 'accepted', scores: [5, 8] })
    expect(parseNext('{"step": "review", "pass": 2, "round": 0}')).toEqual({ kind: 'role', step: 'review', pass: 2, round: 0 })
  })

  it('refuses output that is not a step', () => {
    expect(() => parseNext('Traceback (most recent call last)')).toThrow('next printed no JSON: Traceback (most recent call last)')
    expect(() => parseNext('{"round": 1}')).toThrow(UpstreamError)
    expect(() => parseNext('{"step": "code", "tasks": ["../x"]}')).toThrow('next printed an unexpected step: tasks.0')
    expect(() => parseNext('{"step": "ask_authors"}')).toThrow('next returned ask_authors without round and tasks')
  })
})

describe('pythonUpstream', () => {
  const upstream = pythonUpstream(process.env)

  it('runs init with the target and the venue, then next in the run directory', async () => {
    const target = join(dir, 'paper.pdf')
    await writeFile(target, '%PDF-1.4 x\n')
    const run = join(dir, 'run')

    await upstream.init(FIXTURE, run, target, 'icse2027')

    expect(await readFile(join(run, 'target.pdf'), 'utf8')).toBe('%PDF-1.4 x\n')
    expect(JSON.parse(await readFile(join(run, 'run.json'), 'utf8'))).toEqual({ venue: 'icse2027' })
    expect(await upstream.next(FIXTURE, run)).toEqual({ kind: 'done', pass: 1, reason: 'accepted', scores: [] })
  })

  it('takes exit 1 with an invalid step as a step, and any other failure as an error', async () => {
    const run = join(dir, 'run')
    await mkdir(run)
    await writeFile(join(run, 'next.json'), JSON.stringify({ step: { step: 'invalid', error: 'review.json: bad' }, exit: 1 }))
    expect(await upstream.next(FIXTURE, run)).toEqual({ kind: 'invalid', pass: 1, error: 'review.json: bad' })

    await writeFile(join(run, 'next.json'), JSON.stringify({ stdout: 'boom', exit: 2 }))
    await expect(upstream.next(FIXTURE, run)).rejects.toThrow('loop.py next exited 2: boom')

    await expect(upstream.init(FIXTURE, run, join(dir, 'paper.pdf'))).rejects.toThrow(`loop.py init exited 1: ${run} exists`)
    await expect(upstream.next(join(dir, 'nowhere'), run)).rejects.toThrow('loop.py next exited 2')
  })

  it('passes repin and extend through with their reasons', async () => {
    const run = join(dir, 'run')
    await mkdir(run)

    await upstream.repin(FIXTURE, run, 'reran it')
    await upstream.extend(FIXTURE, run, 2, 'two more')

    expect(await readFile(join(run, 'repin.log'), 'utf8')).toBe('--reason reran it')
    expect(await readFile(join(run, 'extend.log'), 'utf8')).toBe('--rounds 2 --reason two more')
  })

  it('names the interpreter when it cannot run at all', async () => {
    await expect(pythonUpstream({ ...process.env, MISHU_PYTHON: join(dir, 'no-python') }).next(FIXTURE, dir)).rejects.toThrow(`could not run ${join(dir, 'no-python')}`)
  })
})
