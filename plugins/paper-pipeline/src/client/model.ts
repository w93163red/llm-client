import type { AgentId, PaperGate, PaperOutcome, PaperRoleSession, PaperRoleSide, PaperRun, PaperStatusPass, PaperStatusRound, PaperStatusSession, PaperStatusStage, PaperTrajectory } from '@mishu/protocol'
import { agentName, capitalize, groupNumber, groupTitle, OUTCOME_WORDS, PASS_CAUSES, roleLabel, STAGE_LABELS, stageTitle } from './labels.ts'

export type NodeState = 'done' | 'now' | 'waiting' | 'next' | 'problem' | 'stopped'
export type LiveState = PaperRoleSession['state'] | 'none'
export type RowKind = 'input' | 'pass' | 'group' | 'stage' | 'round' | 'task' | 'session'

export interface Chip {
  readonly id: string
  readonly label: string
  readonly agent?: AgentId
  readonly session?: string
  readonly live: LiveState
  readonly count: number
}

export interface Detail {
  readonly note?: string
  readonly error?: string
  readonly file?: string
  readonly budget?: string
  readonly session?: string
}

export interface Step {
  readonly key: string
  readonly role: string
  readonly side: PaperRoleSide
  readonly pass: number
  readonly stage: string
  readonly round: number
  readonly task?: string
  readonly outcome?: PaperOutcome
  readonly score?: number
  readonly verdict?: string
  readonly artifact?: string
  readonly invalid: boolean
  readonly live?: PaperRoleSession
}

export interface Row {
  readonly id: string
  readonly kind: RowKind
  readonly step?: Step
  readonly number?: string
  readonly title: string
  readonly result: string
  readonly made: readonly Chip[]
  readonly judged: readonly Chip[]
  readonly detail?: Detail
  readonly children: readonly Row[]
  state: NodeState
  gates: PaperGate[]
  open: boolean
}

export interface Status {
  readonly tone: 'running' | 'waiting' | 'done' | 'stopped'
  readonly bold: string
  readonly text: string
  readonly session?: string
}

export interface Check {
  readonly id: string
  readonly name: string
  readonly value: string
  readonly gap: boolean
}

export interface Output {
  readonly name: string
  readonly path: string
  readonly file: boolean
}

export interface RunModel {
  readonly title: string
  readonly meta: string
  readonly status: Status
  readonly rows: readonly Row[]
  readonly checks: readonly Check[]
  readonly outputs: readonly Output[]
  readonly looseGates: readonly PaperGate[]
}

const KEY = /^p(\d+)\/([a-z-]+)\/r(\d+)\/([a-z-]+)(?:\/([\w-]+))?(?:~[0-9a-f]+)?$/

export interface ParsedKey {
  readonly pass: number
  readonly stage: string
  readonly round: number
  readonly role: string
  readonly task?: string
}

export function parseKey(key: string): ParsedKey | undefined {
  const match = KEY.exec(key)
  if (match === null) return undefined
  const [, pass, stage, round, role, task] = match
  if (pass === undefined || stage === undefined || round === undefined || role === undefined) return undefined
  return { pass: Number(pass), stage, round: Number(round), role, ...(task === undefined ? {} : { task }) }
}



const baseKey = (key: string): string => key.split('~')[0] ?? key

type LiveIndex = ReadonlyMap<string, readonly PaperRoleSession[]>

function liveIndex(run: PaperRun): LiveIndex {
  const index = new Map<string, PaperRoleSession[]>()
  for (const pass of run.passes) {
    for (const stage of pass.stages) {
      for (const round of stage.rounds) {
        for (const session of round.sessions) {
          const key = baseKey(session.key)
          index.set(key, [...(index.get(key) ?? []), session])
        }
      }
    }
  }
  return index
}

function liveOf(index: LiveIndex, key: string): PaperRoleSession | undefined {
  const entries = index.get(key) ?? []
  return entries.find((e) => e.state === 'working' || e.state === 'needs-you') ?? entries.at(-1)
}

interface Placed {
  readonly s: PaperStatusSession
  readonly live: PaperRoleSession | undefined
}

function chipsOf(placed: readonly Placed[], side: 'made' | 'judged'): Chip[] {
  const wanted = placed.filter((p) => (side === 'judged') === (p.s.side === 'critic'))
  const roles = [...new Set(wanted.map((p) => p.s.role))]
  return roles.map((role) => {
    const entries = wanted.filter((p) => p.s.role === role)
    const lives = entries.flatMap((p) => (p.live === undefined ? [] : [p.live]))
    const live: LiveState = lives.some((l) => l.state === 'needs-you') ? 'needs-you' : lives.some((l) => l.state === 'working') ? 'working' : lives.length === 0 ? 'none' : 'ended'
    const first = lives[0]
    const only = entries.length === 1 ? lives[0] : undefined
    return {
      id: role,
      label: entries.length > 1 ? `${roleLabel(role)} (${String(entries.length)})` : roleLabel(role),
      ...(first === undefined ? {} : { agent: first.agent }),
      ...(only === undefined ? {} : { session: only.session }),
      live,
      count: entries.length,
    }
  })
}

const MAX_CHIP_ROLES = 2

function chips(placed: readonly Placed[]): { made: Chip[]; judged: Chip[] } {
  const made = chipsOf(placed, 'made')
  const judged = chipsOf(placed, 'judged')
  return made.length > MAX_CHIP_ROLES || judged.length > MAX_CHIP_ROLES ? { made: [], judged: [] } : { made, judged }
}

const withCount = (n: number, one: string | undefined, many: string | undefined): string => `${String(n)} ${n === 1 ? (one ?? 'item') : (many ?? 'items')}`

function resultOf(placed: readonly Placed[], stage: string, rounds: number): string {
  const label = STAGE_LABELS[stage]
  const sessions = placed.map((p) => p.s)
  const parts: string[] = []
  if (rounds > 1) parts.push(`${String(rounds)} rounds`)
  const tasks = new Set(sessions.flatMap((s) => (s.task === undefined ? [] : [s.task])))
  const counted = sessions.filter((s) => s.task === undefined && s.count !== undefined && s.side !== 'critic')
  if (tasks.size >= 2) parts.push(withCount(tasks.size, label?.one, label?.many))
  else if (counted.length === 1 && counted[0]?.count !== undefined && label?.many !== undefined) parts.push(withCount(counted[0].count, label.one, label.many))
  const judged = sessions.filter((s) => s.side === 'critic' && s.state === 'done')
  const scores = judged.flatMap((s) => (s.score === undefined ? [] : [s.score]))
  if (scores.length > 0) parts.push(`Score ${scores.join(', ')}`)
  const verdicts = judged.flatMap((s) => (s.verdict === undefined ? [] : [s.verdict]))
  if (tasks.size >= 2 && scores.length === 0 && verdicts.length >= 2) {
    const tally = new Map<string, number>()
    for (const word of verdicts) tally.set(word, (tally.get(word) ?? 0) + 1)
    parts.push(...[...tally].map(([word, n]) => `${String(n)} ${word}`))
  } else {
    const last = judged.findLast((s) => s.outcome !== undefined)
    if (last?.outcome !== undefined) parts.push(OUTCOME_WORDS[last.outcome])
  }
  return parts.join(', ')
}

function sessionResult(s: PaperStatusSession, live: PaperRoleSession | undefined, stage: string): string {
  if (s.state === 'invalid') return 'Invalid artifact'
  if (s.state === 'pending') return live?.state === 'working' ? 'Running' : live?.state === 'needs-you' ? 'Needs you' : ''
  const parts: string[] = []
  if (s.score !== undefined) parts.push(`Score ${String(s.score)}`)
  if (s.score !== undefined && s.outcome !== undefined) parts.push(OUTCOME_WORDS[s.outcome])
  else if (s.verdict !== undefined) parts.push(capitalize(s.verdict))
  else if (s.outcome !== undefined) parts.push(OUTCOME_WORDS[s.outcome])
  if (s.better !== undefined) parts.push(s.better ? 'Better' : 'Not better')
  if (s.count !== undefined && s.side !== 'critic') {
    const label = STAGE_LABELS[stage]
    if (label?.many !== undefined) parts.push(withCount(s.count, label.one, label.many))
  }
  return parts.join(', ')
}

function sessionState(s: PaperStatusSession, live: PaperRoleSession | undefined): NodeState {
  if (s.state === 'done') return 'done'
  if (s.state === 'invalid') return 'problem'
  if (live?.state === 'needs-you') return 'waiting'
  return live?.state === 'working' || live?.state === 'ended' ? 'now' : 'next'
}

function aggregate(states: readonly NodeState[]): NodeState {
  if (states.includes('problem')) return 'problem'
  if (states.includes('now')) return 'now'
  if (states.includes('stopped')) return 'stopped'
  if (states.every((s) => s === 'done')) return 'done'
  return states.every((s) => s === 'next') ? 'next' : 'now'
}

function stepOf(s: PaperStatusSession, live: PaperRoleSession | undefined): Step | undefined {
  const key = parseKey(s.key)
  if (key === undefined) return undefined
  return {
    key: s.key,
    role: s.role,
    side: s.side,
    pass: key.pass,
    stage: key.stage,
    round: key.round,
    ...(key.task === undefined ? {} : { task: key.task }),
    ...(s.outcome === undefined ? {} : { outcome: s.outcome }),
    ...(s.score === undefined ? {} : { score: s.score }),
    ...(s.verdict === undefined ? {} : { verdict: s.verdict }),
    ...(s.state === 'pending' ? {} : { artifact: s.artifact }),
    invalid: s.state === 'invalid',
    ...(live === undefined ? {} : { live }),
  }
}

function sessionRow(s: PaperStatusSession, live: PaperRoleSession | undefined, stage: string, children: readonly Row[]): Row {
  const state = sessionState(s, live)
  const step = stepOf(s, live)
  const detail: Detail = {
    ...(s.note === undefined ? {} : { note: s.note }),
    ...(s.error === undefined ? {} : { error: s.error }),
    ...(s.state === 'done' || s.state === 'invalid' ? { file: s.artifact } : {}),
    ...(live?.state === 'needs-you' ? { session: live.session } : {}),
  }
  return {
    id: s.key,
    kind: 'session',
    ...(step === undefined ? {} : { step }),
    title: roleLabel(s.role),
    result: sessionResult(s, live, stage),
    made: chipsOf([{ s, live }], s.side === 'critic' ? 'judged' : 'made'),
    judged: [],
    detail,
    children,
    state,
    gates: [],
    open: false,
  }
}

const REFINES = new Set(['refine', 'engineer'])

function sessionRows(placed: readonly Placed[], stage: string): Row[] {
  const rows: Row[] = []
  let sender: { readonly p: Placed; readonly children: Row[] } | undefined
  const flush = (): void => {
    if (sender === undefined) return
    rows.push(sessionRow(sender.p.s, sender.p.live, stage, sender.children))
    sender = undefined
  }
  for (const p of placed) {
    if (sender !== undefined && p.s.side !== 'candidate') {
      sender.children.push(sessionRow(p.s, p.live, stage, []))
      continue
    }
    flush()
    if (p.s.side === 'critic' && p.s.outcome !== undefined && REFINES.has(p.s.outcome)) sender = { p, children: [] }
    else rows.push(sessionRow(p.s, p.live, stage, []))
  }
  flush()
  return rows
}

function taskTitle(stage: string, task: string): string {
  const one = STAGE_LABELS[stage]?.one
  return `${capitalize(one ?? 'task')} ${task}`
}

function roundItems(round: PaperStatusRound, stage: string, roundId: string, index: LiveIndex): Row[] {
  const placed: Placed[] = round.sessions.map((s) => ({ s, live: liveOf(index, s.key) }))
  const segments: Placed[][] = []
  const byTask = new Map<string, Placed[]>()
  for (const p of placed) {
    const { task } = p.s
    if (task === undefined) {
      const previous = segments.at(-1)
      if (previous !== undefined && previous[0]?.s.task === undefined) previous.push(p)
      else segments.push([p])
    } else {
      const inTask = byTask.get(task)
      if (inTask === undefined) {
        byTask.set(task, [p])
        segments.push(byTask.get(task) ?? [])
      } else inTask.push(p)
    }
  }
  return segments.flatMap((segment): Row[] => {
    const task = segment[0]?.s.task
    if (task === undefined) return sessionRows(segment, stage)
    const children = sessionRows(segment, stage)
    const { made, judged } = chips(segment)
    return [
      {
        id: `${roundId}/${task}`,
        kind: 'task',
        title: taskTitle(stage, task),
        result: resultOf(segment, stage, 1),
        made,
        judged,
        children,
        state: aggregate(children.map((c) => c.state)),
        gates: [],
        open: false,
      },
    ]
  })
}

const STATE_OF: Readonly<Record<string, NodeState>> = { done: 'done', active: 'now', pending: 'next', invalid: 'problem' }

function stageRow(pass: number, stage: PaperStatusStage, index: LiveIndex, budgets: Readonly<Record<string, number>>): Row {
  const id = `p${String(pass)}/${stage.stage}`
  const placed: Placed[] = stage.rounds.flatMap((r) => r.sessions.map((s) => ({ s, live: liveOf(index, s.key) })))
  const split = stage.rounds.length > 1
  const children: Row[] = split
    ? stage.rounds.map((round) => {
        const roundId = `${id}/r${String(round.k)}`
        const inRound: Placed[] = round.sessions.map((s) => ({ s, live: liveOf(index, s.key) }))
        const { made, judged } = chips(inRound)
        return {
          id: roundId,
          kind: 'round',
          title: `Round ${String(round.k)}`,
          result: resultOf(inRound, stage.stage, 1),
          made,
          judged,
          children: roundItems(round, stage.stage, roundId, index),
          state: STATE_OF[round.state] ?? 'next',
          gates: [],
          open: false,
        }
      })
    : stage.rounds.flatMap((round) => roundItems(round, stage.stage, id, index))
  const budget = STAGE_LABELS[stage.stage]?.budget
  const limit = budget === undefined ? undefined : budgets[budget]
  const { made, judged } = chips(placed)
  return {
    id,
    kind: 'stage',
    title: stageTitle(stage.stage),
    result: resultOf(placed, stage.stage, stage.rounds.length),
    made,
    judged,
    ...(limit === undefined || budget === undefined ? {} : { detail: { budget: `${budget.replace(/_/g, ' ')}: ${String(limit)}` } }),
    children,
    state: STATE_OF[stage.state] ?? 'next',
    gates: [],
    open: false,
  }
}

function groupRows(pass: PaperStatusPass, index: LiveIndex, budgets: Readonly<Record<string, number>>): Row[] {
  const groups: { readonly id: string; readonly rows: Row[] }[] = []
  for (const stage of pass.stages) {
    let group = groups.find((g) => g.id === stage.group)
    if (group === undefined) {
      group = { id: stage.group, rows: [] }
      groups.push(group)
    }
    group.rows.push(stageRow(pass.index, stage, index, budgets))
  }
  return groups.map((group) => {
    const id = `p${String(pass.index)}/g${group.id}`
    const states = group.rows.map((r) => r.state)
    const sessions = group.rows.reduce((sum, stage) => sum + countSessions(stage), 0)
    return {
      id,
      kind: 'group',
      number: groupNumber(group.id),
      title: groupTitle(group.id),
      result: states.every((s) => s === 'done') && sessions > 0 ? withCount(sessions, 'session', 'sessions') : '',
      made: [],
      judged: [],
      children: group.rows,
      state: aggregate(states),
      gates: [],
      open: true,
    }
  })
}

function countSessions(row: Row): number {
  return (row.kind === 'session' ? 1 : 0) + row.children.reduce((sum, child) => sum + countSessions(child), 0)
}

function allRows(rows: readonly Row[]): Row[] {
  return rows.flatMap((row) => [row, ...allRows(row.children)])
}

const STATE_WORDS: Readonly<Record<NodeState, string>> = { done: '', next: '', now: 'Running', waiting: 'Waiting for you', problem: 'Invalid artifact', stopped: 'Stopped' }

function place(rows: readonly Row[], gates: readonly PaperGate[], trajectory: PaperTrajectory): PaperGate[] {
  const byId = new Map(allRows(rows).map((row) => [row.id, row]))
  const lastPass = trajectory.passes.at(-1)
  const reached = lastPass?.stages.findLast((s) => s.rounds.length > 0)
  const loose: PaperGate[] = []
  for (const gate of gates) {
    const ids: string[] = ['input']
    if (gate.kind === 'new-data') {
      const base = `p${String(gate.pass)}/review`
      ids.splice(0, 1, `${base}/r${String(gate.round)}`, base)
    } else if (gate.kind === 'stalled') {
      const key = parseKey(gate.step)
      if (key !== undefined) {
        const stage = `p${String(key.pass)}/${key.stage}`
        const round = `${stage}/r${String(key.round)}`
        ids.splice(0, 1, baseKey(gate.step), ...(key.task === undefined ? [] : [`${round}/${key.task}`]), round, stage)
      } else ids.length = 0
    } else if (gate.kind === 'budget' && lastPass !== undefined && reached !== undefined) {
      const stage = `p${String(lastPass.index)}/${reached.stage}`
      ids.splice(0, 1, `${stage}/r${String(reached.rounds.at(-1)?.k ?? 0)}`, stage)
    } else if (gate.kind !== 'input-changed') ids.length = 0
    const target = ids.map((id) => byId.get(id)).find((row) => row !== undefined)
    if (target === undefined) loose.push(gate)
    else target.gates.push(gate)
  }
  return loose
}

function settle(row: Row, stopped: boolean): void {
  for (const child of row.children) settle(child, stopped)
  if (row.gates.length > 0 || row.children.some((c) => c.state === 'waiting')) row.state = 'waiting'
  else if (stopped && (row.state === 'now' || (row.kind === 'session' && row.state === 'next' && row.made.some((chip) => chip.live !== 'none')))) row.state = 'stopped'
  else if (row.kind === 'pass' && row.children.length > 0) row.state = aggregate(row.children.map((c) => c.state))
  row.open = row.kind === 'group' || row.kind === 'pass' ? row.open : ['now', 'waiting', 'problem', 'stopped'].includes(row.state)
}

function passRows(trajectory: PaperTrajectory, index: LiveIndex): Row[] {
  const { passes, budgets } = trajectory
  if (passes.length === 1 && passes[0] !== undefined) return groupRows(passes[0], index, budgets)
  return passes.map((pass) => {
    const children = groupRows(pass, index, budgets)
    return {
      id: `p${String(pass.index)}`,
      kind: 'pass',
      title: `Pass ${String(pass.index + 1)}`,
      result: PASS_CAUSES[pass.cause],
      made: [],
      judged: [],
      children,
      state: aggregate(children.map((c) => c.state)),
      gates: [],
      open: true,
    }
  })
}

function gateText(gate: PaperGate): string {
  switch (gate.kind) {
    case 'new-data':
      return `The rebuttal plan asks the authors for data on ${withCount(gate.taskIds.length, 'task', 'tasks')}.`
    case 'input-changed':
      return `${withCount(gate.files.length, 'file', 'files')} under the target changed since the run pinned them.`
    case 'budget':
      return `The ${gate.reason.replace(/_/g, ' ')} budget is spent.`
    case 'stalled':
      return `The step ${gate.step} ended twice without its artifact.`
    case 'problem':
      return gate.message
  }
}

function statusOf(run: PaperRun, trajectory: PaperTrajectory, index: LiveIndex): Status {
  if (run.status === 'stopped') return { tone: 'stopped', bold: 'Stopped.', text: 'You stopped this run.' }
  const gate = run.gates[0]
  if (gate !== undefined) return { tone: 'waiting', bold: 'Waiting for you.', text: gateText(gate) }
  if (run.status === 'finished') {
    switch (trajectory.next.reason) {
      case 'refinement-lost':
        return { tone: 'done', bold: 'Done.', text: 'The refinement did not beat the earlier result, so the earlier result is exported.' }
      case 'no-good-idea':
        return { tone: 'done', bold: 'Done without a good idea.', text: 'No idea passed the evaluation, so nothing was exported.' }
      default:
        return { tone: 'done', bold: 'Accepted.', text: 'The meta-reviewer accepted the paper.' }
    }
  }
  const live = [...index.values()].flat().filter((s) => s.state === 'working' || s.state === 'needs-you')
  const lastPass = trajectory.passes.at(-1)
  const where = (key: string): string => {
    const parsed = parseKey(key)
    const stage = lastPass?.stages.find((s) => s.stage === parsed?.stage)
    return stage === undefined ? '' : `${groupNumber(stage.group)} ${stageTitle(stage.stage)}. `
  }
  const [first] = live
  if (first === undefined) return { tone: 'running', bold: 'Starting the next step.', text: '' }
  const waiting = live.find((s) => s.state === 'needs-you')
  if (waiting !== undefined) return { tone: 'waiting', bold: 'Waiting for you.', text: `${roleLabel(waiting.role)} (${agentName(waiting.agent)}) needs your approval in its session.`, session: waiting.session }
  if (live.length === 1) return { tone: 'running', bold: where(first.key).trim() || 'Running.', text: `${roleLabel(first.role)} (${agentName(first.agent)}) is running.`, session: first.session }
  return { tone: 'running', bold: where(first.key).trim() || 'Running.', text: `${String(live.length)} sessions are running.` }
}

function checksOf(trajectory: PaperTrajectory): Check[] {
  const audits = trajectory.export?.audits
  const checks: Check[] = []
  const score = audits?.score
  checks.push({
    id: 'I1',
    name: 'Scores reproduce',
    gap: score === undefined,
    value: score === undefined ? 'Not run yet' : score.passed ? `Reproducible, ${withCount(score.scores.length, 'score', 'scores')} checked` : `Not reproducible: ${score.scores.filter((s) => !s.match).map((s) => s.id).join(', ')}`,
  })
  const specs = trajectory.passes.flatMap((p) => p.stages.flatMap((s) => s.rounds.flatMap((r) => r.sessions.filter((x) => x.role === 'spec-checker' && x.state === 'done'))))
  const flagged = specs.filter((s) => s.outcome === 'reject').length
  checks.push({
    id: 'I2',
    name: 'No rule-breaking code',
    gap: specs.length === 0,
    value: specs.length === 0 ? 'Not run yet' : flagged === 0 ? `No violation, 0 of ${String(specs.length)}` : `${String(flagged)} of ${String(specs.length)} flagged`,
  })
  checks.push({ id: 'I3', name: 'Citations exist', gap: true, value: 'Not checked by this pipeline' })
  const method = audits?.method
  checks.push({
    id: 'I4',
    name: 'Method matches code',
    gap: method === undefined,
    value: method === undefined ? 'Not run yet' : `${capitalize(method.verdict)}${method.rectified ? ', method section rewritten' : ''}`,
  })
  checks.push({ id: 'cost', name: 'Cost', gap: true, value: 'Not recorded' })
  return checks
}

function outputsOf(trajectory: PaperTrajectory): Output[] {
  const out = trajectory.export
  if (out === undefined) return []
  return [
    { name: 'Paper', path: out.paper, file: true },
    { name: 'Idea', path: out.idea, file: true },
    { name: 'Results', path: out.results, file: true },
    { name: 'Code', path: out.codebase, file: false },
  ]
}

export function buildModel(run: PaperRun, trajectory: PaperTrajectory): RunModel {
  const index = liveIndex(run)
  const rows = passRows(trajectory, index)
  const input: Row = {
    id: 'input',
    kind: 'input',
    title: 'Scientific problem',
    result: 'Your input',
    made: [],
    judged: [],
    detail: { note: `${withCount(trajectory.inputs.files, 'file', 'files')} pinned under target/` },
    children: [],
    state: 'done',
    gates: [],
    open: false,
  }
  const looseGates = place([input, ...rows], run.gates, trajectory)
  for (const row of [input, ...rows]) settle(row, run.status === 'stopped')
  const last = trajectory.passes.length
  return {
    title: run.title,
    meta: [`Venue ${trajectory.venue}`, last === 1 ? '1 pass' : `${String(last)} passes`, `started ${run.createdAt.slice(0, 10)}`].join(', '),
    status: statusOf(run, trajectory, index),
    rows: [input, ...rows],
    checks: checksOf(trajectory),
    outputs: run.status === 'finished' ? outputsOf(trajectory) : [],
    looseGates,
  }
}

export const stateWord = (state: NodeState): string => STATE_WORDS[state]

export function summaryOf(run: PaperRun): string {
  if (run.status === 'stopped') return 'Stopped'
  if (run.status === 'planning') return 'Project setup'
  if (run.status === 'finished') return run.step?.reason === 'no-good-idea' ? 'Finished, no good idea' : 'Finished'
  if (run.status === 'waiting') return run.gates.length === 1 ? 'Waiting for you' : `Waiting for you, ${String(run.gates.length)} decisions`
  const key = run.step?.step === 'run' ? run.step.sessions?.[0] : undefined
  const parsed = key === undefined ? undefined : parseKey(key)
  return parsed === undefined ? 'Running' : `${stageTitle(parsed.stage)}, ${roleLabel(parsed.role).toLowerCase()} running`
}

export function runOfSession(runs: readonly PaperRun[], sessionId: string): { readonly run: PaperRun; readonly entry?: PaperRoleSession } | undefined {
  for (const run of runs) {
    if (run.session === sessionId || run.chatSessions.some((id) => id === sessionId)) return { run }
    for (const pass of run.passes) {
      for (const stage of pass.stages) {
        for (const round of stage.rounds) {
          const entry = round.sessions.find((s) => s.session === sessionId)
          if (entry !== undefined) return { run, entry }
        }
      }
    }
  }
  return undefined
}
