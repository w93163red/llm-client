import { describe, expect, it } from 'vitest'
import type { PaperRun, PaperTrajectory } from '@mishu/protocol'
import { buildLanes, detailOf, formatDuration, nodeLabel } from '../src/client/lanes.ts'
import type { LaneGraph } from '../src/client/lanes.ts'
import { buildModel } from '../src/client/model.ts'
import type { Row } from '../src/client/model.ts'
import { runOf, trajectoryOf } from './client-fixtures.ts'
import type { Fixture, RunOptions } from './client-fixtures.ts'

const all = (rows: readonly Row[]): Row[] => rows.flatMap((row) => [row, ...all(row.children)])
const everyOpen = (rows: readonly Row[]): Record<string, boolean> => Object.fromEntries(all(rows).map((row) => [row.id, true]))

function graphOf(name: Fixture, options?: RunOptions, edit?: (trajectory: PaperTrajectory, run: PaperRun) => void, open: boolean | Record<string, boolean> = true): LaneGraph {
  const trajectory = structuredClone(trajectoryOf(name))
  const run = structuredClone(runOf(name, options))
  edit?.(trajectory, run)
  const model = buildModel(run, trajectory)
  return buildLanes(model.rows, open === true ? everyOpen(model.rows) : open === false ? {} : open)
}

const node = (graph: LaneGraph, id: string) => {
  const found = graph.nodes.find((n) => n.id === id || n.acts.some((a) => a.id === id))
  if (found === undefined) throw new Error(`no node ${id}`)
  return found
}
const edgeKinds = (graph: LaneGraph, from: string, to: string): string[] => graph.edges.filter((e) => e.from === node(graph, from).id && e.to === node(graph, to).id).map((e) => e.kind)

const SUBSET = 'p0/subset/r0'
const ABLATION = 'p0/ablation/r0'

describe('a lane for each session, from its side', () => {
  const graph = graphOf('finished')

  it('puts a session in the lane of its role side, whatever the stage', () => {
    expect(node(graph, 'p0/limitations/r0/limitation-extractor').lane).toBe('candidate')
    expect(node(graph, 'p0/limitations/r0/limitation-verifier').lane).toBe('critic')
    expect(node(graph, 'p0/limitations/r1/limitation-extractor').lane).toBe('refine')
    expect(node(graph, 'p0/evolution/r1/idea-evolver').lane).toBe('refine')
    expect(node(graph, 'p0/select/r0/selector').lane).toBe('critic')
  })

  it('draws a candidate as an artifact, a critic as a verdict, and your input in the You lane', () => {
    expect(['p0/limitations/r0/limitation-extractor', 'p0/limitations/r0/limitation-verifier', 'input#you'].map((id) => node(graph, id).kind)).toEqual(['artifact', 'verdict', 'start'])
    expect(node(graph, 'input#you').lane).toBe('you')
  })

  it('gives each lane a head with the role and agent of its latest session', () => {
    expect(graph.heads.map((head) => `${head.name}:${head.status}:${head.agent ?? ''}`)).toEqual(['Candidate:Completed:opencode', 'Critic:Completed:claude', 'Refine:Completed:claude', 'You:Completed:'])
  })
})

describe('where a lane forks and merges', () => {
  const graph = graphOf('finished')

  it('puts parallel tasks of a round on their own rails, and the first of them on the main rail', () => {
    expect(['s0', 's1', 'k1-e0', 's2'].map((task) => node(graph, `${SUBSET}/subset-coder/${task}`).slot)).toEqual([0, 1, 2, 3])
    expect(['s0', 's1', 'k1-e0', 's2'].map((task) => node(graph, `${SUBSET}/subset-critic/${task}`).slot)).toEqual([0, 1, 2, 3])
  })

  const railsOf = (g: LaneGraph, lane: string, stage: string) => g.rails.filter((r) => r.lane === lane && node(g, r.first).stage === stage)

  it('runs each parallel slot as one rail from a single fork to a single merge, in the Critic lane too', () => {
    const critic = railsOf(graph, 'critic', '0/subset').filter((r) => node(graph, r.first).round === 0)
    expect(critic.map((r) => r.slot)).toEqual([1, 2, 3])
    expect(critic.map((r) => r.nodes)).toEqual(['s1', 'k1-e0', 's2'].map((task) => [`${SUBSET}/subset-critic/${task}`]))
    expect(critic.every((r) => r.first === `${SUBSET}/subset-critic/s0` && r.last === `${SUBSET}/subset-critic/s2` && r.forkFromNode && !r.mergeIntoNode)).toBe(true)
    const candidate = railsOf(graph, 'candidate', '0/subset').filter((r) => node(graph, r.first).round === 0)
    expect(candidate.map((r) => r.slot)).toEqual([1, 2, 3])
  })

  it('forks from the planner into the parallel coders, and the coders flow into the critic', () => {
    const rails = railsOf(graph, 'candidate', '0/ablation')
    expect(rails.map((r) => `${String(r.slot)}:${r.first.split('/').at(-1) ?? ''}`)).toEqual(['1:ablation-planner', '2:ablation-planner'])
    expect(rails.every((r) => r.forkFromNode && !r.mergeIntoNode && r.last === `${ABLATION}/ablation-coder/a2`)).toBe(true)
    expect(edgeKinds(graph, `${ABLATION}/ablation-coder/a2`, `${ABLATION}/ablation-critic`)).toEqual(['flow'])
    expect(node(graph, `${ABLATION}/ablation-critic`).slot).toBe(0)
  })

  it('does not run a rail from one stage into the next', () => {
    expect(graph.rails.length).toBeGreaterThan(0)
    expect(graph.rails.every((r) => node(graph, r.first).stage === node(graph, r.last).stage && node(graph, r.first).round === node(graph, r.last).round)).toBe(true)
  })

  it('lists every node of a slot on its rail and no other', () => {
    expect(graph.rails.every((r) => r.nodes.every((id) => node(graph, id).slot === r.slot && node(graph, id).lane === r.lane))).toBe(true)
    expect(graph.nodes.filter((n) => n.slot !== 0).every((n) => graph.rails.some((r) => r.nodes.includes(n.id)))).toBe(true)
  })

  it('rides a later round of a candidate on a side rail that forks and merges around it', () => {
    const edited = graphOf('finished', undefined, (trajectory, run) => {
      for (const side of [trajectory.passes[0]?.stages.find((s) => s.stage === 'limitations')?.rounds[1]?.sessions[0]]) if (side !== undefined) side.side = 'candidate'
      const entry = run.passes[0]?.stages.find((s) => s.stage === 'limitations')?.rounds[1]?.sessions[0]
      if (entry !== undefined) entry.side = 'candidate'
    })
    expect(node(edited, 'p0/limitations/r1/limitation-extractor').slot).toBe(1)
    expect(edited.rails.find((r) => r.nodes.includes('p0/limitations/r1/limitation-extractor'))).toMatchObject({ forkFromNode: false, mergeIntoNode: false })
  })
})

describe('the sent-back curves', () => {
  const graph = graphOf('finished')

  it('draws a candidate to its critic as a flow and a back edge as a retry', () => {
    expect(edgeKinds(graph, `${ABLATION}/ablation-critic`, `${ABLATION}/full-set-engineer`)).toEqual(['retry'])
    expect(edgeKinds(graph, `${ABLATION}/full-set-engineer`, `${ABLATION}/spec-checker`)).toEqual(['flow'])
    expect(edgeKinds(graph, 'p0/limitations/r0/limitation-extractor', 'p0/limitations/r0/limitation-verifier')).toEqual(['flow'])
  })

  it('draws a critic that leads to the next round as a retry into that round', () => {
    expect(edgeKinds(graph, 'p0/limitations/r0/limitation-verifier', 'p0/limitations/r1/limitation-extractor')).toEqual(['retry'])
    expect(edgeKinds(graph, 'p0/subset/r0/subset-critic/s0', 'p0/subset/r1/subset-engineer/s0')).toEqual(['retry'])
  })

  it('counts a later round as a send back even when the critic names no outcome', () => {
    expect(edgeKinds(graph, 'p0/seed-ideas/r0/novelty-checker', 'p0/seed-ideas/r1/idea-generator')).toEqual(['retry'])
  })

  it('counts a critic that leads into a candidate of the next round as a send back too', () => {
    const edited = graphOf('finished', undefined, (trajectory, run) => {
      const stage = trajectory.passes[0]?.stages.find((s) => s.stage === 'limitations')
      for (const s of stage?.rounds[0]?.sessions ?? []) delete s.outcome
      const next = stage?.rounds[1]?.sessions[0]
      if (next !== undefined) next.side = 'candidate'
      const entry = run.passes[0]?.stages.find((s) => s.stage === 'limitations')?.rounds[1]?.sessions[0]
      if (entry !== undefined) entry.side = 'candidate'
    })
    expect(edgeKinds(edited, 'p0/limitations/r0/limitation-verifier', 'p0/limitations/r1/limitation-extractor')).toEqual(['retry'])
  })

  it('counts a critic that leads into the Refine lane as a send back whatever its outcome', () => {
    const edited = graphOf('finished', undefined, (trajectory) => {
      for (const stage of trajectory.passes[0]?.stages ?? []) for (const round of stage.rounds) for (const s of round.sessions) if (s.role === 'ablation-critic') delete s.outcome
    })
    expect(edgeKinds(edited, `${ABLATION}/ablation-critic`, `${ABLATION}/full-set-engineer`)).toEqual(['retry'])
  })
})

describe('a collapsed row takes the nodes of its children', () => {
  const edit = (trajectory: PaperTrajectory): void => {
    const subset = trajectory.passes[0]?.stages.find((s) => s.stage === 'subset')
    let score = 2
    for (const round of subset?.rounds ?? []) for (const s of round.sessions) if (s.side === 'critic') s.score = (score += 3) % 10
  }
  const model = buildModel(runOf('finished'), (() => { const t = structuredClone(trajectoryOf('finished')); edit(t); return t })())

  it('shows one node per lane on the closed row, with the count of what is inside', () => {
    const graph = buildLanes(model.rows, { ...everyOpen(model.rows), 'p0/subset': false })
    const onRow = graph.nodes.filter((n) => n.rowId === 'p0/subset')
    expect(onRow.map((n) => `${n.lane}:${n.kind}:${String(n.acts.length)}:${String(n.slot)}`)).toEqual(['candidate:artifact:4:0', 'critic:verdict:5:0', 'refine:artifact:1:0'])
    expect(graph.nodes.some((n) => n.rowId.startsWith('p0/subset/'))).toBe(false)
  })

  it('gives a critic summary the best and the last score', () => {
    const graph = buildLanes(model.rows, { ...everyOpen(model.rows), 'p0/subset': false })
    const critics = all(model.rows).filter((r) => r.step?.stage === 'subset' && r.step.side === 'critic').map((r) => r.step?.score ?? 0)
    const summary = graph.nodes.find((n) => n.rowId === 'p0/subset' && n.lane === 'critic')
    expect([summary?.best, summary?.last]).toEqual([Math.max(...critics), critics.at(-1)])
  })

  it('reattaches the curves to the summary, with no loop on it', () => {
    const graph = buildLanes(model.rows, { ...everyOpen(model.rows), 'p0/subset': false })
    const summary = (lane: string) => graph.nodes.find((n) => n.rowId === 'p0/subset' && n.lane === lane)?.id
    expect(graph.edges.some((e) => e.from === summary('candidate') && e.to === summary('critic') && e.kind === 'flow')).toBe(true)
    expect(graph.edges.some((e) => e.from === e.to)).toBe(false)
    expect(graph.edges.every((e) => graph.nodes.some((n) => n.id === e.from) && graph.nodes.some((n) => n.id === e.to))).toBe(true)
  })

  it('hoists onto the outermost closed row, however deep the child', () => {
    const graph = buildLanes(model.rows, {})
    expect(graph.nodes.filter((n) => n.lane !== 'you').every((n) => all(model.rows).find((r) => r.id === n.rowId)?.kind !== 'session')).toBe(true)
    expect(graph.nodes.filter((n) => n.lane === 'candidate').reduce((sum, n) => sum + n.acts.length, 0)).toBe(graphOf('finished').nodes.filter((n) => n.lane === 'candidate').length)
  })
})

describe('where the run is not yet, and where it needs you', () => {
  it('draws the sessions and stages not reached as hollow nodes joined by a dotted curve', () => {
    const graph = graphOf('running', { state: (key) => (key === 'p0/ablation/r0/ablation-critic' ? 'working' : undefined) })
    const ahead = graph.nodes.filter((n) => n.rowId === 'p0/review')
    expect(ahead.map((n) => `${n.lane}:${n.kind}:${n.state}`)).toEqual(['candidate:artifact:next', 'critic:verdict:next'])
    expect(graph.edges.find((e) => e.from === ahead[0]?.id && e.to === ahead[1]?.id)).toMatchObject({ kind: 'flow', tone: 'next' })
    expect(node(graph, 'p0/ablation/r0/ablation-critic').state).toBe('now')
    expect(graph.heads.find((h) => h.lane === 'critic')).toMatchObject({ status: 'Running', agent: 'opencode' })
  })

  it('puts a gate in the You lane on the row that waits, and the lane waits', () => {
    const graph = graphOf('finished', { status: 'waiting', gates: [{ id: 'g1', kind: 'new-data', pass: 1, round: 0, taskIds: ['t1'], plan: '/runs/plan.md' }] })
    const wait = graph.nodes.find((n) => n.kind === 'wait')
    expect(wait).toMatchObject({ lane: 'you', rowId: 'p1/review', state: 'now' })
    expect(graph.heads.find((h) => h.lane === 'you')?.status).toBe('Waiting')
  })

  it('draws an invalid artifact as an error node and the lane as failed', () => {
    const graph = graphOf('finished', undefined, (trajectory) => {
      const session = trajectory.passes[0]?.stages[0]?.rounds[0]?.sessions[1]
      if (session !== undefined) session.state = 'invalid'
    })
    expect(node(graph, 'p0/limitations/r0/limitation-verifier').kind).toBe('error')
    expect(graph.heads.find((h) => h.lane === 'critic')?.status).toBe('Failed')
  })

  it('names a lane with nothing started as not started', () => {
    const graph = graphOf('fresh', { status: 'working' })
    expect(graph.heads.map((h) => `${h.name}:${h.status}`)).toEqual(['Candidate:Not started', 'Critic:Not started', 'Refine:Not started', 'You:Completed'])
  })
})

describe('what a click on a node shows', () => {
  const stamped = (): PaperRun => {
    const run = structuredClone(runOf('finished'))
    const entry = run.passes[0]?.stages[0]?.rounds[0]?.sessions[0]
    if (entry !== undefined) Object.assign(entry, { startedAt: '2026-11-23T10:00:00.000Z', endedAt: '2026-11-23T10:03:12.000Z', files: ['pass-0/01-limitations/r0/notes.md'] })
    return run
  }
  const model = buildModel(stamped(), trajectoryOf('finished'))
  const graph = buildLanes(model.rows, everyOpen(model.rows))

  it('names the session by its role and agent, never by the agent alone', () => {
    expect(nodeLabel(node(graph, 'p0/limitations/r0/limitation-extractor'))).toBe('Extractor, OpenCode')
    expect(graph.nodes.filter((n) => n.lane !== 'you').every((n) => !nodeLabel(n).includes(' session'))).toBe(true)
  })

  it('carries state, result, start time, duration, files and the session to open', () => {
    const detail = detailOf(node(graph, 'p0/limitations/r0/limitation-extractor'))
    expect(detail).toMatchObject({ lane: 'Candidate', state: 'Completed', startedAt: '2026-11-23T10:00:00.000Z', durationMs: 192000, session: 's1', running: false })
    expect(detail.files).toContain('pass-0/01-limitations/r0/notes.md')
    expect(detail.files).toContain('01-limitations/r0/limitations.md')
  })

  it('lists the steps of a collapsed row and offers no session for it', () => {
    const closed = buildLanes(model.rows, {})
    const summary = closed.nodes.find((n) => n.rowId === 'p0/limitations' && n.lane === 'critic')
    expect(summary).toBeDefined()
    const detail = detailOf(summary ?? node(closed, 'input#you'))
    expect(detail.count).toBeGreaterThan(1)
    expect(detail.session).toBeUndefined()
    expect(detail.steps.length).toBe(detail.count)
  })

  it('reads a running session as running, with no end', () => {
    const running = buildModel(runOf('running', { state: (key) => (key === 'p0/ablation/r0/ablation-critic' ? 'working' : undefined) }), trajectoryOf('running'))
    const g = buildLanes(running.rows, everyOpen(running.rows))
    expect(detailOf(node(g, 'p0/ablation/r0/ablation-critic'))).toMatchObject({ state: 'Running', running: true })
  })

  it('formats a duration for the pane', () => {
    expect([formatDuration(4000), formatDuration(30_000), formatDuration(192000), formatDuration(3_900_000)]).toEqual(['4 s', '30 s', '3 min 12 s', '1 h 05 min'])
  })
})
