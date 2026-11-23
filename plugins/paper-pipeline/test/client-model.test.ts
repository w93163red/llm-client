import { describe, expect, it } from 'vitest'
import { SessionId } from '@mishu/protocol'
import { buildModel, parseKey, runOfSession, summaryOf } from '../src/client/model.ts'
import type { Row } from '../src/client/model.ts'
import { parseTarget } from '../src/client/target.ts'
import { runOf, trajectoryOf } from './client-fixtures.ts'
import type { Fixture, RunOptions } from './client-fixtures.ts'

const all = (rows: readonly Row[]): Row[] => rows.flatMap((row) => [row, ...all(row.children)])
const modelOf = (name: Fixture, options?: RunOptions) => buildModel(runOf(name, options), trajectoryOf(name))
const find = (rows: readonly Row[], id: string): Row => {
  const row = all(rows).find((candidate) => candidate.id === id)
  if (row === undefined) throw new Error(`no row ${id}`)
  return row
}

describe('the run tree of a running run', () => {
  const model = modelOf('running', { state: (key) => (key === 'p0/ablation/r0/ablation-critic' ? 'working' : undefined) })

  it('puts the process in Table 1 order with every stage listed, reached or not', () => {
    const groups = model.rows.filter((row) => row.kind === 'group').map((row) => `${row.number ?? ''} ${row.title}`)
    expect(groups).toEqual(['3.1 Generating novel seed ideas', '3.2 Evaluating ideas', '3.3 Refining ideas', '3.4 Ablation studies', '3.5, 3.6 Drafting and meta-reviewing'])
    expect(find(model.rows, 'p0/g3.5-3.6').children.map((stage) => stage.title)).toEqual(['Initial drafting', 'Peer-review', 'Meta-review', 'Method audit', 'Score audit'])
  })

  it('marks the path to the running session, with finished work done and the rest next', () => {
    const states = (ids: readonly string[]) => ids.map((id) => find(model.rows, id).state)
    expect(states(['p0/g3.1', 'p0/g3.3', 'p0/g3.4', 'p0/ablation', 'p0/ablation/r0/ablation-critic', 'p0/g3.5-3.6', 'p0/review'])).toEqual(['done', 'done', 'now', 'now', 'now', 'next', 'next'])
  })

  it('opens the groups and the running path, and leaves finished stages closed', () => {
    expect(['p0/g3.1', 'p0/ablation', 'p0/ablation/r0/ablation-critic', 'p0/limitations', 'p0/review'].map((id) => find(model.rows, id).open)).toEqual([true, true, true, false, false])
  })

  it('says where the run is, with the session to open', () => {
    expect({ ...model.status, session: model.status.session === undefined ? 'none' : 'some' }).toEqual({ tone: 'running', bold: '3.4 Ablation study.', text: 'Ablation critic (OpenCode) is running.', session: 'some' })
  })

  it('gives each finished stage its own result from the files', () => {
    expect(['limitations', 'subset', 'full-set', 'spec-filter', 'evolution'].map((id) => find(model.rows, `p0/${id}`).result)).toEqual(['2 rounds, Accept', '2 rounds, 4 ideas, 1 engineer, 4 good', '4 ideas, 4 good', '4 ideas, 4 clean', '1 idea'])
  })

  it('names the sessions of a stage as chips, "made by" then "judged by"', () => {
    const limitations = find(model.rows, 'p0/limitations')
    expect([limitations.made.map((chip) => `${chip.label}/${chip.agent ?? ''}`), limitations.judged.map((chip) => chip.label)]).toEqual([['Extractor (2)/opencode'], ['Verifier (2)']])
    const critic = find(model.rows, 'p0/ablation/r0/ablation-critic')
    expect(critic.made.map((chip) => ({ label: chip.label, live: chip.live, session: chip.session !== undefined }))).toEqual([{ label: 'Ablation critic', live: 'working', session: true }])
  })

  it('states the checks and says gaps are gaps', () => {
    expect(model.checks.map((check) => `${check.id}: ${check.value}${check.gap ? ' (gap)' : ''}`)).toEqual([
      'I1: Not run yet (gap)',
      'I2: No violation, 0 of 4',
      'I3: Not checked by this pipeline (gap)',
      'I4: Not run yet (gap)',
      'cost: Not recorded (gap)',
    ])
  })
})

describe('the run tree of a finished run', () => {
  const model = modelOf('finished')

  it('lists each pass, all open, so the whole process stays on one page', () => {
    const passes = model.rows.filter((row) => row.kind === 'pass')
    expect(passes.map((pass) => `${pass.title}: ${pass.result}, ${pass.open ? 'open' : 'closed'}`)).toEqual(['Pass 1: From the start, open', "Pass 2: Started by the ablation critic's refinement, open"])
  })

  it('nests a back edge under the critic that sent it', () => {
    const critic = find(model.rows, 'p0/ablation/r0/ablation-critic')
    expect(critic.result).toBe('Refine')
    expect(critic.children.map((child) => `${child.title}: ${child.result}`)).toEqual(['Full-set engineer: ', 'Spec checker: Clean', 'Result comparison: Better'])
    expect(find(model.rows, 'p0/ablation').children.map((child) => child.title)).toEqual(['Ablation planner', 'Ablation a1', 'Ablation a2', 'Ablation critic'])
  })

  it('says the run was accepted and lists the outputs', () => {
    expect(model.status).toEqual({ tone: 'done', bold: 'Accepted.', text: 'The meta-reviewer accepted the paper.' })
    expect(model.outputs).toEqual([
      { name: 'Paper', path: 'pass-1/07-paper/paper/main.pdf', file: true },
      { name: 'Idea', path: 'pass-0/06-ablation/refine/idea.md', file: true },
      { name: 'Results', path: 'pass-0/06-ablation/refine/result.md', file: true },
      { name: 'Code', path: 'pass-0/06-ablation/refine/code', file: false },
    ])
    expect(model.checks.slice(0, 5).map((check) => check.value)).toEqual(['Reproducible, 1 score checked', 'No violation, 0 of 5', 'Not checked by this pipeline', 'Aligned', 'Not recorded'])
  })

  it('shows the review score with its verdict', () => {
    expect(find(model.rows, 'p1/review').result).toBe('Score 8, Accept')
  })
})

describe('a session that waits for the user', () => {
  it('turns the path to it waiting and says which session needs approval', () => {
    const critic = 'p0/ablation/r0/ablation-critic'
    const model = modelOf('running', { state: (key) => (key === critic ? 'needs-you' : undefined) })

    expect([critic, 'p0/ablation', 'p0/g3.4'].map((id) => find(model.rows, id).state)).toEqual(['waiting', 'waiting', 'waiting'])
    expect(find(model.rows, critic).detail?.session).toMatch(/^s\d+$/)
    expect(model.status).toMatchObject({ tone: 'waiting', bold: 'Waiting for you.', text: 'Ablation critic (OpenCode) needs your approval in its session.' })
  })
})

describe('gates sit on the node that waits', () => {
  it('puts a new-data gate on the review stage and turns the path to it waiting', () => {
    const model = modelOf('finished', { status: 'waiting', gates: [{ id: 'g1', kind: 'new-data', pass: 1, round: 0, taskIds: ['t1'], plan: '/runs/plan.md' }] })
    expect(find(model.rows, 'p1/review').gates.map((g) => g.kind)).toEqual(['new-data'])
    expect(['p1/review', 'p1/g3.5-3.6', 'p1'].map((id) => find(model.rows, id).state)).toEqual(['waiting', 'waiting', 'waiting'])
    expect(model.status).toEqual({ tone: 'waiting', bold: 'Waiting for you.', text: 'The rebuttal plan asks the authors for data on 1 task.' })
  })

  it('puts a stalled gate on the session whose step ended twice', () => {
    const step = 'p0/ablation/r0/ablation-critic'
    const model = modelOf('running', { status: 'waiting', gates: [{ id: 'g1', kind: 'stalled', step, sessions: [SessionId.parse('a'), SessionId.parse('b')] }] })
    expect(find(model.rows, step).gates.map((g) => g.kind)).toEqual(['stalled'])
    expect(find(model.rows, step).state).toBe('waiting')
  })

  it('puts an input-changed gate on the problem row, and a problem gate beside the status', () => {
    const changed = modelOf('running', { status: 'waiting', gates: [{ id: 'g1', kind: 'input-changed', files: ['/runs/target/paper.md'], error: 'changed' }] })
    expect(find(changed.rows, 'input').gates.map((g) => g.kind)).toEqual(['input-changed'])
    const problem = modelOf('running', { status: 'waiting', gates: [{ id: 'g1', kind: 'problem', message: 'next failed' }] })
    expect(problem.looseGates.map((g) => g.kind)).toEqual(['problem'])
    expect(problem.status.text).toBe('next failed')
  })

  it('puts a budget gate on the last stage the run reached', () => {
    const model = modelOf('finished', { status: 'waiting', gates: [{ id: 'g1', kind: 'budget', reason: 'peer_review_rounds', budget: 'peer_review_rounds' }] })
    expect(find(model.rows, 'p1/score-audit').gates.map((g) => g.kind)).toEqual(['budget'])
    expect(model.status.text).toBe('The peer review rounds budget is spent.')
  })
})

describe('a run that nothing has started', () => {
  it('has the first stage as the running one, from 3.1, with only its first session waiting to start', () => {
    const model = modelOf('fresh', { status: 'working' })
    expect(find(model.rows, 'p0/limitations').state).toBe('now')
    expect(find(model.rows, 'p0/g3.2').state).toBe('next')
    expect(all(model.rows).filter((row) => row.kind === 'session').map((row) => `${row.id} ${row.state}`)).toEqual(['p0/limitations/r0/limitation-extractor next'])
  })

  it('shows a stopped run as stopped, not running', () => {
    const model = modelOf('fresh', { status: 'stopped' })
    expect(find(model.rows, 'p0/limitations').state).toBe('stopped')
    expect(model.status).toEqual({ tone: 'stopped', bold: 'Stopped.', text: 'You stopped this run.' })
  })

  it('shows the session a stop cut as stopped too', () => {
    const model = modelOf('fresh', { status: 'stopped', state: () => 'cut' })
    expect(find(model.rows, 'p0/limitations/r0/limitation-extractor').state).toBe('stopped')
  })
})

describe('keys and lookups', () => {
  it('reads a session key, with a retry suffix', () => {
    expect(parseKey('p1/review/r2/reviewer')).toEqual({ pass: 1, stage: 'review', round: 2, role: 'reviewer' })
    expect(parseKey('p0/subset/r0/subset-coder/s3~1a2b3c4d')).toEqual({ pass: 0, stage: 'subset', round: 0, role: 'subset-coder', task: 's3' })
    expect(parseKey('review')).toBeUndefined()
  })

  it('finds the run and the role of a session, and a chat of the run', () => {
    const run = runOf('finished')
    const entry = run.passes[0]?.stages[0]?.rounds[0]?.sessions[0]
    expect(runOfSession([run], entry?.session ?? '')?.entry?.role).toBe('limitation-extractor')
    expect(runOfSession([run], 'chat')?.entry).toBeUndefined()
    expect(runOfSession([run], 'root')?.run.id).toBe('demo')
    expect(runOfSession([run], 'elsewhere')).toBeUndefined()
  })

  it('summarises a run for the list', () => {
    expect([summaryOf(runOf('finished')), summaryOf({ ...runOf('fresh'), status: 'waiting', gates: [{ kind: 'problem', id: 'g', message: 'm' }] })]).toEqual(['Finished', 'Waiting for you'])
    expect(summaryOf({ ...runOf('fresh'), step: { step: 'run', sessions: ['p0/limitations/r0/limitation-extractor'] } })).toBe('Finding limitations, extractor running')
  })
})

describe('the target of a new run', () => {
  it('takes an arXiv id, an arXiv address and any other web address', () => {
    expect(parseTarget('2609.19644')).toEqual({ kind: 'ok', target: { kind: 'arxiv', id: '2609.19644' } })
    expect(parseTarget(' arXiv:2609.19644v2 ')).toEqual({ kind: 'ok', target: { kind: 'arxiv', id: '2609.19644v2' } })
    expect(parseTarget('https://arxiv.org/abs/2609.19644')).toEqual({ kind: 'ok', target: { kind: 'arxiv', id: '2609.19644' } })
    expect(parseTarget('https://arxiv.org/pdf/2609.19644v1.pdf')).toEqual({ kind: 'ok', target: { kind: 'arxiv', id: '2609.19644v1' } })
    expect(parseTarget('https://example.org/paper.pdf')).toEqual({ kind: 'ok', target: { kind: 'url', url: 'https://example.org/paper.pdf' } })
  })

  it('refuses a local path and says what to enter', () => {
    expect(parseTarget('')).toEqual({ kind: 'empty' })
    expect(parseTarget('/home/me/paper.pdf')).toEqual({ kind: 'bad', message: 'Enter an arXiv id such as 2609.19644, or an http or https address of the PDF.' })
  })
})
