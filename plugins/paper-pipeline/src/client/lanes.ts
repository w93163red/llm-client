import type { AgentId } from '@mishu/protocol'
import { agentName, roleLabel } from './labels.ts'
import type { NodeState, Row } from './model.ts'

export type LaneId = 'candidate' | 'critic' | 'refine' | 'you'
export type GlyphKind = 'start' | 'artifact' | 'verdict' | 'wait' | 'error'
export type ActState = 'done' | 'now' | 'next' | 'stopped'
export type EdgeKind = 'flow' | 'retry'
export type LaneStatus = 'Running' | 'Waiting' | 'Completed' | 'Failed' | 'Stopped' | 'Not started'

export const LANES: readonly LaneId[] = ['candidate', 'critic', 'refine', 'you']
export const LANE_NAMES: Readonly<Record<LaneId, string>> = { candidate: 'Candidate', critic: 'Critic', refine: 'Refine', you: 'You' }

const SENT_BACK = new Set(['refine', 'engineer', 'reject'])
const MAX_SLOT = 4

export interface Act {
  readonly id: string
  readonly rowId: string
  readonly lane: LaneId
  readonly kind: GlyphKind
  readonly state: ActState
  readonly row: Row
  readonly slot: number
  readonly placeholder?: true
}

export interface LaneNode {
  readonly id: string
  readonly rowId: string
  readonly lane: LaneId
  readonly kind: GlyphKind
  readonly state: ActState
  readonly slot: number
  readonly order: number
  readonly stage: string
  readonly round: number
  readonly acts: readonly Act[]
  readonly best?: number
  readonly last?: number
}

export interface LaneEdge {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly kind: EdgeKind
  readonly tone: ActState
}

export interface LaneRail {
  readonly id: string
  readonly lane: LaneId
  readonly slot: number
  readonly first: string
  readonly last: string
  readonly forkFromNode: boolean
  readonly mergeIntoNode: boolean
  readonly nodes: readonly string[]
}

export interface LaneHead {
  readonly lane: LaneId
  readonly name: string
  readonly status: LaneStatus
  readonly role?: string
  readonly agent?: AgentId
  readonly session?: string
}

export interface LaneGraph {
  readonly heads: readonly LaneHead[]
  readonly nodes: readonly LaneNode[]
  readonly edges: readonly LaneEdge[]
  readonly rails: readonly LaneRail[]
  readonly acts: readonly Act[]
}

const stateOf = (state: NodeState): ActState => (state === 'now' || state === 'waiting' ? 'now' : state === 'next' ? 'next' : state === 'stopped' ? 'stopped' : 'done')

function ownActs(row: Row): Act[] {
  const acts: Act[] = []
  const { step } = row
  if (row.kind === 'session' && step !== undefined) {
    acts.push({
      id: row.id,
      rowId: row.id,
      lane: step.side,
      kind: step.invalid ? 'error' : step.side === 'critic' ? 'verdict' : 'artifact',
      state: stateOf(row.state),
      row,
      slot: 0,
    })
  }
  if (row.kind === 'stage' && row.state === 'next' && row.children.length === 0) {
    acts.push({ id: `${row.id}#candidate`, rowId: row.id, lane: 'candidate', kind: 'artifact', state: 'next', row, slot: 0, placeholder: true })
    acts.push({ id: `${row.id}#critic`, rowId: row.id, lane: 'critic', kind: 'verdict', state: 'next', row, slot: 0, placeholder: true })
  }
  const waits = row.gates.length > 0 || (row.kind === 'session' && row.state === 'waiting')
  if (waits) acts.push({ id: `${row.id}#you`, rowId: row.id, lane: 'you', kind: 'wait', state: 'now', row, slot: 0 })
  else if (row.kind === 'input') acts.push({ id: `${row.id}#you`, rowId: row.id, lane: 'you', kind: 'start', state: 'done', row, slot: 0 })
  return acts
}

function collect(rows: readonly Row[]): Act[] {
  const acts: Act[] = []
  const walk = (row: Row): void => {
    acts.push(...ownActs(row))
    row.children.forEach(walk)
  }
  rows.forEach(walk)
  return placeOnRails(acts)
}

const stageOf = (act: Act): string => (act.row.step === undefined ? '' : `${String(act.row.step.pass)}/${act.row.step.stage}`)

const roundIndex = (act: Act): number => act.row.step?.round ?? -1

const roundOf = (act: Act): string => `${String(act.row.step?.pass)}/${act.row.step?.stage ?? ''}/${String(act.row.step?.round)}`

function placeOnRails(acts: readonly Act[]): Act[] {
  const tasks = new Map<string, string[]>()
  const mains = new Set<string>()
  for (const act of acts) {
    const { step } = act.row
    if (act.lane === 'you' || step === undefined) continue
    const round = roundOf(act)
    if (step.task === undefined) mains.add(round)
    else if (!(tasks.get(round) ?? []).includes(step.task)) tasks.set(round, [...(tasks.get(round) ?? []), step.task])
  }
  return acts.map((act) => {
    const { step } = act.row
    if (act.lane === 'you' || step === undefined) return act
    const round = roundOf(act)
    const ordinal = step.task === undefined ? -1 : (tasks.get(round) ?? []).indexOf(step.task)
    const parallel = ordinal < 0 ? 0 : ordinal + (mains.has(round) ? 1 : 0)
    const retry = act.lane === 'candidate' && step.round > 0 ? 1 : 0
    const slot = parallel + retry
    return { ...act, slot: slot <= MAX_SLOT ? slot : 1 + ((slot - 1) % MAX_SLOT) }
  })
}

interface Block {
  readonly task: string | undefined
  readonly acts: Act[]
}

interface Link {
  readonly from: Act
  readonly to: Act
  readonly kind: EdgeKind
}

function flowKind(from: Act, to: Act, nextRound: boolean): EdgeKind {
  if (from.lane !== 'critic') return 'flow'
  const outcome = from.row.step?.outcome
  return nextRound || to.lane === 'refine' || (outcome !== undefined && SENT_BACK.has(outcome)) ? 'retry' : 'flow'
}

function blocksOf(acts: readonly Act[]): Block[] {
  const blocks: Block[] = []
  for (const act of acts) {
    const task = act.row.step?.task
    const last = blocks.at(-1)
    if (last !== undefined && last.task === task) last.acts.push(act)
    else blocks.push({ task, acts: [act] })
  }
  return blocks
}

interface Group {
  readonly tasked: boolean
  readonly blocks: Block[]
}

function groupsOf(acts: readonly Act[]): Group[] {
  const groups: Group[] = []
  for (const block of blocksOf(acts)) {
    const last = groups.at(-1)
    const tasked = block.task !== undefined
    const same = tasked && last?.tasked === true ? last.blocks.find((b) => b.task === block.task) : undefined
    if (same !== undefined) same.acts.push(...block.acts)
    else if (tasked && last?.tasked === true) last.blocks.push(block)
    else groups.push({ tasked, blocks: [block] })
  }
  return groups
}

function roundLinks(acts: readonly Act[]): Link[] {
  const links: Link[] = []
  const groups = groupsOf(acts)
  for (const group of groups) {
    for (const block of group.blocks) {
      block.acts.forEach((act, i) => {
        const next = block.acts[i + 1]
        if (next !== undefined) links.push({ from: act, to: next, kind: flowKind(act, next, false) })
      })
    }
  }
  groups.forEach((group, i) => {
    const previous = groups[i - 1]
    if (previous === undefined) return
    for (const end of previous.blocks.flatMap((b) => b.acts.at(-1) ?? [])) {
      for (const start of group.blocks.flatMap((b) => b.acts[0] ?? [])) links.push({ from: end, to: start, kind: flowKind(end, start, false) })
    }
  })
  return links
}

function laterRoundLinks(before: readonly Act[], here: readonly Act[]): Link[] {
  const links: Link[] = []
  let untasked = false
  for (const group of groupsOf(here)) {
    for (const block of group.blocks) {
      const first = block.acts[0]
      if (first === undefined || (block.task === undefined && untasked)) continue
      if (block.task === undefined) untasked = true
      const origin = before.findLast((act) => act.row.step?.task === block.task)
      if (origin !== undefined) links.push({ from: origin, to: first, kind: flowKind(origin, first, true) })
    }
  }
  return links
}

function actLinks(acts: readonly Act[]): Link[] {
  const links: Link[] = []
  const rounds = new Map<string, Act[]>()
  for (const act of acts) {
    if (act.lane === 'you' || act.row.step === undefined) continue
    const key = roundOf(act)
    rounds.set(key, [...(rounds.get(key) ?? []), act])
  }
  const stages = new Map<string, { readonly round: number; readonly acts: Act[] }[]>()
  for (const [key, list] of rounds) {
    links.push(...roundLinks(list))
    const stage = key.slice(0, key.lastIndexOf('/'))
    stages.set(stage, [...(stages.get(stage) ?? []), { round: list[0]?.row.step?.round ?? 0, acts: list }])
  }
  for (const list of stages.values()) {
    const ordered = [...list].sort((a, b) => a.round - b.round)
    for (let i = 1; i < ordered.length; i++) links.push(...laterRoundLinks(ordered[i - 1]?.acts ?? [], ordered[i]?.acts ?? []))
  }
  for (const act of acts.filter((a) => a.placeholder === true && a.lane === 'candidate')) {
    const critic = acts.find((a) => a.rowId === act.rowId && a.lane === 'critic' && a.placeholder === true)
    if (critic !== undefined) links.push({ from: act, to: critic, kind: 'flow' })
  }
  for (const wait of acts.filter((act) => act.kind === 'wait')) {
    const own = acts.find((act) => act.rowId === wait.rowId && act.lane !== 'you')
    const source = own ?? acts.slice(0, acts.indexOf(wait)).findLast((act) => act.lane !== 'you' && act.state !== 'next')
    if (source !== undefined) links.push({ from: source, to: wait, kind: 'flow' })
  }
  return links
}

interface Placement {
  readonly act: Act
  readonly host: Row
}

function place(rows: readonly Row[], opened: Readonly<Record<string, boolean>>, acts: readonly Act[]): { placed: Placement[]; order: Map<string, number> } {
  const byRow = new Map<string, Act[]>()
  for (const act of acts) byRow.set(act.rowId, [...(byRow.get(act.rowId) ?? []), act])
  const placed: Placement[] = []
  const order = new Map<string, number>()
  const walk = (row: Row, hidden: Row | undefined): void => {
    const host = hidden ?? row
    if (hidden === undefined) order.set(row.id, order.size)
    for (const act of byRow.get(row.id) ?? []) placed.push({ act, host })
    const open = opened[row.id] ?? row.open
    const below = hidden ?? (open ? undefined : row)
    for (const child of row.children) walk(child, below)
  }
  rows.forEach((row) => { walk(row, undefined) })
  return { placed, order }
}

function summaryState(states: readonly ActState[]): ActState {
  if (states.every((s) => s === 'done')) return 'done'
  if (states.every((s) => s === 'next')) return 'next'
  if (states.includes('now')) return 'now'
  return states.includes('stopped') ? 'stopped' : 'now'
}

function nodesOf(placed: readonly Placement[], order: ReadonlyMap<string, number>): { nodes: LaneNode[]; of: Map<string, LaneNode> } {
  const groups = new Map<string, Placement[]>()
  for (const p of placed) {
    const key = `${p.host.id}|${p.act.lane}`
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  const nodes: LaneNode[] = []
  const of = new Map<string, LaneNode>()
  for (const [key, members] of groups) {
    const [first] = members
    if (first === undefined) continue
    const acts = members.map((m) => m.act)
    const own = first.host.id === first.act.rowId
    let node: LaneNode
    if (members.length === 1) {
      node = { id: first.act.id, rowId: first.host.id, lane: first.act.lane, kind: first.act.kind, state: first.act.state, slot: own ? first.act.slot : 0, order: order.get(first.host.id) ?? 0, stage: stageOf(first.act), round: roundIndex(first.act), acts }
    } else {
      const scores = acts.flatMap((act) => (act.row.step?.score === undefined ? [] : [act.row.step.score]))
      const base = acts.find((a) => a.kind === 'wait') ?? acts[0]
      node = {
        id: `sum:${key}`,
        rowId: first.host.id,
        lane: first.act.lane,
        kind: acts.some((a) => a.kind === 'error') ? 'error' : (base?.kind ?? first.act.kind),
        state: summaryState(acts.map((a) => a.state)),
        slot: 0,
        order: order.get(first.host.id) ?? 0,
        stage: stageOf(first.act),
        round: roundIndex(first.act),
        acts,
        ...(scores.length === 0 ? {} : { best: Math.max(...scores), last: scores.at(-1) ?? 0 }),
      }
    }
    nodes.push(node)
    for (const act of acts) of.set(act.id, node)
  }
  nodes.sort((a, b) => a.order - b.order || LANES.indexOf(a.lane) - LANES.indexOf(b.lane))
  return { nodes, of }
}

const PRIORITY: Readonly<Record<EdgeKind, number>> = { retry: 2, flow: 1 }

function railsOf(nodes: readonly LaneNode[]): LaneRail[] {
  const rails: LaneRail[] = []
  for (const lane of LANES) {
    const seq = nodes.filter((n) => n.lane === lane)
    let start = 0
    while (start < seq.length) {
      const head = seq[start]
      let end = start
      while (seq[end + 1] !== undefined && seq[end + 1]?.stage === head?.stage && seq[end + 1]?.round === head?.round) end += 1
      const region = seq.slice(start, end + 1)
      const first = region[0]
      const last = region.at(-1)
      if (first !== undefined && last !== undefined) {
        for (const slot of [...new Set(region.map((n) => n.slot))].filter((n) => n !== 0).sort((a, b) => a - b)) {
          rails.push({ id: `rail:${lane}:${first.id}:${String(slot)}`, lane, slot, first: first.id, last: last.id, forkFromNode: first.slot === 0, mergeIntoNode: last.slot === 0, nodes: region.filter((n) => n.slot === slot).map((n) => n.id) })
        }
      }
      start = end + 1
    }
  }
  return rails
}

function headOf(lane: LaneId, nodes: readonly LaneNode[]): LaneHead {
  const acts = nodes.filter((n) => n.lane === lane).flatMap((n) => n.acts)
  const reached = acts.filter((a) => a.state !== 'next')
  const current = acts.findLast((a) => a.state === 'now') ?? reached.at(-1)
  const status: LaneStatus = acts.some((a) => a.kind === 'error')
    ? 'Failed'
    : lane === 'you'
      ? acts.some((a) => a.kind === 'wait') ? 'Waiting' : reached.length > 0 ? 'Completed' : 'Not started'
      : acts.some((a) => a.state === 'now' && a.row.state === 'waiting')
        ? 'Waiting'
        : acts.some((a) => a.state === 'stopped')
          ? 'Stopped'
          : acts.some((a) => a.state === 'now')
            ? 'Running'
            : reached.length > 0 ? 'Completed' : 'Not started'
  const step = current?.row.step
  const live = step?.live
  return {
    lane,
    name: LANE_NAMES[lane],
    status,
    ...(step === undefined ? {} : { role: roleLabel(step.role) }),
    ...(live === undefined ? {} : { agent: live.agent, session: live.session }),
  }
}

export function buildLanes(rows: readonly Row[], opened: Readonly<Record<string, boolean>>): LaneGraph {
  const acts = collect(rows)
  const { placed, order } = place(rows, opened, acts)
  const { nodes, of } = nodesOf(placed, order)
  const best = new Map<string, LaneEdge>()
  const add = (from: LaneNode | undefined, to: LaneNode | undefined, kind: EdgeKind): void => {
    if (from === undefined || to === undefined || from === to) return
    const key = `${from.id}>${to.id}`
    const found = best.get(key)
    if (found !== undefined && PRIORITY[found.kind] >= PRIORITY[kind]) return
    best.set(key, { id: key, from: from.id, to: to.id, kind, tone: to.state })
  }
  for (const link of actLinks(acts)) add(of.get(link.from.id), of.get(link.to.id), link.kind)
  return { heads: LANES.map((lane) => headOf(lane, nodes)), nodes, edges: [...best.values()], rails: railsOf(nodes), acts }
}

export function nodeLabel(node: LaneNode): string {
  const [only] = node.acts
  if (node.acts.length > 1 || only === undefined) return `${String(node.acts.length)} steps in the ${LANE_NAMES[node.lane]} lane`
  return actLabel(only)
}

export function actLabel(act: Act): string {
  if (act.kind === 'wait') return 'Waiting for you'
  if (act.kind === 'start') return 'Your input'
  const step = act.row.step
  if (step === undefined) return `${act.row.title}, ${LANE_NAMES[act.lane].toLowerCase()} not started`
  const agent = step.live?.agent
  return agent === undefined ? roleLabel(step.role) : `${roleLabel(step.role)}, ${agentName(agent)}`
}

export const STATE_WORDS: Readonly<Record<ActState, string>> = { done: 'Completed', now: 'Running', next: 'Not started', stopped: 'Stopped' }

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${String(seconds)} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${String(minutes)} min ${String(seconds % 60).padStart(2, '0')} s`
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, '0')} min`
}

export interface NodeDetail {
  readonly title: string
  readonly lane: string
  readonly state: string
  readonly count: number
  readonly steps: readonly string[]
  readonly result?: string
  readonly note?: string
  readonly error?: string
  readonly startedAt?: string
  readonly durationMs?: number
  readonly running: boolean
  readonly files: readonly string[]
  readonly session?: string
  readonly gates: number
  readonly best?: number
  readonly last?: number
}

export function detailOf(node: LaneNode): NodeDetail {
  const [only] = node.acts
  const base = { title: nodeLabel(node), lane: LANE_NAMES[node.lane], state: STATE_WORDS[node.state], count: node.acts.length, steps: node.acts.map(actLabel), running: false, files: [] as string[], gates: 0 }
  if (node.acts.length !== 1 || only === undefined) return { ...base, ...(node.best === undefined ? {} : { best: node.best }), ...(node.last === undefined ? {} : { last: node.last }) }
  const { row } = only
  const live = row.step?.live
  if (only.kind === 'start') return base
  if (only.kind === 'wait') return { ...base, gates: row.gates.length, ...(live?.state === 'needs-you' ? { session: live.session } : {}) }
  const started = live?.startedAt
  const ended = live?.endedAt
  const artifact = row.step?.artifact
  return {
    ...base,
    ...(row.result === '' ? {} : { result: row.result }),
    ...(row.detail?.note === undefined ? {} : { note: row.detail.note }),
    ...(row.detail?.error === undefined ? {} : { error: row.detail.error }),
    ...(started === undefined ? {} : { startedAt: started }),
    ...(started === undefined || ended === undefined ? {} : { durationMs: Date.parse(ended) - Date.parse(started) }),
    running: only.state === 'now' && ended === undefined && live !== undefined,
    files: [...new Set([...(artifact === undefined ? [] : [artifact]), ...(live?.files ?? [])])],
    ...(live === undefined ? {} : { session: live.session }),
  }
}
