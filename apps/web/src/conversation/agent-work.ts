import type { SubagentFacts, ToolKind, ToolStatus } from '@mishu/protocol'
import type { Item, ItemTurnEnd } from './items.ts'
import { isSubagentTool, subagentLabel } from './work.ts'

export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'stopped'

export interface TaskEntry {
  readonly index: number
  readonly content: string
  readonly status: TaskStatus
}

export type SubagentState = 'running' | 'done' | 'failed' | 'stopped'

export interface SubagentEntry {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly state: SubagentState
  readonly background: boolean
  readonly startedAt: string
  readonly endedAt: string | null
  readonly durationMs: number | null
  readonly steps: number
  readonly tokens: number | null
  readonly report: string | null
  readonly source: 'parent' | 'codex'
}

export interface AgentWork {
  readonly tasks: readonly TaskEntry[] | null
  readonly subagents: readonly SubagentEntry[]
}

export interface WorkTool {
  readonly type: 'tool'
  readonly parent?: string
  readonly toolCallId: string
  readonly title: string
  readonly toolKind: ToolKind
  readonly rawInput: unknown
  readonly startedAt: string
  readonly status: ToolStatus
  readonly durationMs: number | null
  readonly subagent?: SubagentFacts | undefined
}

export interface WorkPlan {
  readonly type: 'plan'
  readonly parent?: string
  readonly turn: number
  readonly entries: readonly { readonly content: string; readonly status: string }[]
}

export interface WorkOther {
  readonly type: Exclude<Item['type'], 'tool' | 'plan'>
  readonly parent?: string
}

export type WorkEntry = WorkTool | WorkPlan | WorkOther

export interface WorkState {
  readonly blocks: readonly WorkEntry[]
  readonly turnEnds: readonly ItemTurnEnd[]
}

const NONE: AgentWork = { tasks: null, subagents: [] }

const HANDBACK = 'SubagentHandback'
const CODEX_START = 'Start subagent '

function field(input: unknown, key: string): unknown {
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[key] : undefined
}

const text = (input: unknown, key: string): string | undefined => {
  const value = field(input, key)
  return typeof value === 'string' && value !== '' ? value : undefined
}

function turnEndOf(turnEnds: readonly ItemTurnEnd[], index: number): ItemTurnEnd | undefined {
  return turnEnds[turnEnds.filter((end) => end.blocks <= index).length]
}

function taskStatus(value: unknown): TaskStatus {
  if (value === 'in_progress' || value === 'completed') return value
  return value === 'cancelled' ? 'stopped' : 'pending'
}

function entriesOf(source: readonly { content: string; status: unknown }[], endsSince: readonly ItemTurnEnd[]): TaskEntry[] {
  const stopped = endsSince.some((end) => end.outcome === 'cancelled')
  return source.map(({ content, status }, index) => {
    const state = taskStatus(status)
    return { index, content, status: stopped && state === 'in_progress' ? 'stopped' : state }
  })
}

function todowriteItems(tool: WorkTool): { content: string; status: unknown }[] {
  const todos = field(tool.rawInput, 'todos')
  if (!Array.isArray(todos)) return []
  return todos.flatMap((todo: unknown) => {
    const content = text(todo, 'content')
    return content === undefined ? [] : [{ content, status: field(todo, 'status') }]
  })
}

function mainPlan(blocks: readonly WorkEntry[]): WorkPlan | undefined {
  return blocks.findLast((block): block is WorkPlan => block.type === 'plan' && block.parent === undefined)
}

function tasksOf({ blocks, turnEnds }: WorkState): readonly TaskEntry[] | null {
  const plan = mainPlan(blocks)
  if (plan !== undefined && plan.entries.length > 0) return entriesOf(plan.entries, turnEnds.slice(plan.turn))
  const index = blocks.findLastIndex((block) => block.type === 'tool' && block.parent === undefined && block.title === 'todowrite')
  const tool = blocks[index]
  if (tool?.type !== 'tool') return null
  const items = todowriteItems(tool)
  return items.length === 0 ? null : entriesOf(items, turnEnds.slice(turnEnds.filter((end) => end.blocks <= index).length))
}

const isoPlus = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString()

interface Closing {
  readonly state: SubagentState
  readonly endedAt: string | null
}

function closing(end: ItemTurnEnd | undefined, failed: boolean): Closing {
  if (end === undefined) return { state: 'running', endedAt: null }
  if (end.outcome === 'cancelled') return { state: 'stopped', endedAt: end.at }
  return { state: failed || end.outcome === 'failed' ? 'failed' : 'done', endedAt: end.at }
}

function subagentEntry(blocks: readonly WorkEntry[], turnEnds: readonly ItemTurnEnd[], tool: WorkTool, index: number): SubagentEntry {
  const children = blocks.flatMap((block, at) => ('parent' in block && block.parent === tool.toolCallId ? [{ block, at }] : []))
  const childTools = children.flatMap(({ block }) => (block.type === 'tool' ? [block] : []))
  const handback = childTools.find((child) => child.title === HANDBACK)
  const facts = tool.subagent
  const background = field(tool.rawInput, 'run_in_background') === true || facts?.background === true
  const end = turnEndOf(turnEnds, index)
  const last = turnEnds.at(-1)
  const late = end !== undefined && end.outcome !== 'cancelled' && end === last && children.some(({ at }) => at >= end.blocks)
  const report = text(handback?.rawInput, 'message') ?? facts?.report ?? null
  const base = {
    id: tool.toolCallId,
    label: facts?.agentType ?? subagentLabel(tool),
    description: text(tool.rawInput, 'description') ?? '',
    background,
    startedAt: tool.startedAt,
    steps: childTools.filter((child) => child !== handback).length,
    tokens: facts?.tokens ?? null,
    report,
    source: 'parent' as const,
  }
  const finished = (state: SubagentState, endedAt: string | null, known: number | null = null): SubagentEntry => {
    const durationMs = known ?? (endedAt === null ? null : Math.max(0, Date.parse(endedAt) - Date.parse(tool.startedAt)))
    return { ...base, state, endedAt, durationMs }
  }
  if (!background) {
    if (tool.status === 'completed') return finished('done', isoPlus(tool.startedAt, facts?.durationMs ?? tool.durationMs ?? 0), facts?.durationMs ?? tool.durationMs)
    if (tool.status === 'failed') return end?.outcome === 'cancelled' ? finished('stopped', end.at) : finished('failed', end?.at ?? null)
    const shut = closing(end, false)
    return finished(shut.state, shut.endedAt)
  }
  if (handback !== undefined) return finished('done', isoPlus(handback.startedAt, handback.durationMs ?? 0))
  if (late) return finished('running', null)
  const shut = closing(end, tool.status === 'failed')
  return finished(shut.state, shut.endedAt)
}

interface CodexRun {
  readonly spawn: WorkTool
  readonly startedAt: string
  readonly turnEnd: ItemTurnEnd | undefined
  readonly finish?: Closing
}

function codexEntries(blocks: readonly WorkEntry[], turnEnds: readonly ItemTurnEnd[]): SubagentEntry[] {
  const threads = new Map<string, CodexRun>()
  blocks.forEach((block, index) => {
    if (block.type !== 'tool') return
    const thread = text(block.rawInput, 'agentThreadId')
    if (thread === undefined) return
    const kind = text(block.rawInput, 'activityKind')
    const run = threads.get(thread)
    if (run === undefined) {
      if (kind === 'started') threads.set(thread, { spawn: block, startedAt: block.startedAt, turnEnd: turnEndOf(turnEnds, index) })
      return
    }
    if (kind === 'interacted' && (run.finish !== undefined || (run.turnEnd !== undefined && index >= run.turnEnd.blocks))) {
      threads.set(thread, { spawn: run.spawn, startedAt: block.startedAt, turnEnd: turnEndOf(turnEnds, index) })
    } else if (run.finish === undefined && (kind === 'completed' || kind === 'interrupted')) {
      threads.set(thread, { ...run, finish: { state: kind === 'completed' ? 'done' : 'stopped', endedAt: block.startedAt } })
    }
  })
  return [...threads.values()].map(({ spawn, startedAt, turnEnd, finish }) => {
    const { state, endedAt } = finish ?? closing(turnEnd, false)
    return {
      id: spawn.toolCallId,
      label: spawn.title.startsWith(CODEX_START) ? spawn.title.slice(CODEX_START.length) : spawn.title,
      description: '',
      state,
      background: false,
      startedAt,
      endedAt,
      durationMs: endedAt === null ? null : Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)),
      steps: 0,
      tokens: null,
      report: null,
      source: 'codex',
    }
  })
}

export function deriveAgentWork(state: WorkState): AgentWork {
  const { blocks, turnEnds } = state
  const tasks = tasksOf(state)
  const parents = new Set<string>()
  for (const block of blocks) {
    const parent = 'parent' in block ? block.parent : undefined
    if (parent !== undefined && !(block.type === 'tool' && parent === block.toolCallId)) parents.add(parent)
  }
  const native = blocks.flatMap((block, index) => (block.type === 'tool' && text(block.rawInput, 'activityKind') === undefined && (isSubagentTool(block) || parents.has(block.toolCallId)) ? [subagentEntry(blocks, turnEnds, block, index)] : []))
  const subagents = [...native, ...codexEntries(blocks, turnEnds)]
  return tasks === null && subagents.length === 0 ? NONE : { tasks, subagents }
}

export const openTasks = (tasks: readonly TaskEntry[] | null): number => (tasks ?? []).filter((task) => task.status === 'pending' || task.status === 'in_progress').length

export const runningSubagents = (subagents: readonly SubagentEntry[]): number => subagents.filter((subagent) => subagent.state === 'running').length

export function currentTask(tasks: readonly TaskEntry[] | null): TaskEntry | null {
  return tasks?.find((task) => task.status === 'in_progress') ?? null
}
