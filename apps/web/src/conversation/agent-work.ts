import { isSubagentTool, subagentLabel } from './work.ts'
import type { Block, ConversationState, PlanBlock, ToolBlock, TurnEnd } from './reducer.ts'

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
  readonly anchor: string
  readonly session: boolean
}

export interface AgentWork {
  readonly tasks: readonly TaskEntry[] | null
  readonly subagents: readonly SubagentEntry[]
}

type WorkState = Pick<ConversationState, 'blocks' | 'turnEnds'>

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

function turnEndOf(turnEnds: readonly TurnEnd[], index: number): TurnEnd | undefined {
  return turnEnds[turnEnds.filter((end) => end.blocks <= index).length]
}

function taskStatus(value: unknown): TaskStatus {
  if (value === 'in_progress' || value === 'completed') return value
  return value === 'cancelled' ? 'stopped' : 'pending'
}

function entriesOf(source: readonly { content: string; status: unknown }[], endsSince: readonly TurnEnd[]): TaskEntry[] {
  const stopped = endsSince.some((end) => end.outcome === 'cancelled')
  return source.map(({ content, status }, index) => {
    const state = taskStatus(status)
    return { index, content, status: stopped && state === 'in_progress' ? 'stopped' : state }
  })
}

function todowriteItems(tool: ToolBlock): { content: string; status: unknown }[] {
  const todos = field(tool.rawInput, 'todos')
  if (!Array.isArray(todos)) return []
  return todos.flatMap((todo: unknown) => {
    const content = text(todo, 'content')
    return content === undefined ? [] : [{ content, status: field(todo, 'status') }]
  })
}

function mainPlan(blocks: readonly Block[]): PlanBlock | undefined {
  return blocks.findLast((block): block is PlanBlock => block.type === 'plan' && block.parent === undefined)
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

function closing(end: TurnEnd | undefined, failed: boolean): Closing {
  if (end === undefined) return { state: 'running', endedAt: null }
  if (end.outcome === 'cancelled') return { state: 'stopped', endedAt: end.at }
  return { state: failed || end.outcome === 'failed' ? 'failed' : 'done', endedAt: end.at }
}

function subagentEntry(blocks: readonly Block[], turnEnds: readonly TurnEnd[], tool: ToolBlock, index: number): SubagentEntry {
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
    anchor: `tool:${tool.toolCallId}`,
    session: true,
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

function codexEntries(blocks: readonly Block[], turnEnds: readonly TurnEnd[]): SubagentEntry[] {
  const activity = blocks.flatMap((block, index) => {
    const kind = block.type === 'tool' ? text(block.rawInput, 'activityKind') : undefined
    const thread = block.type === 'tool' ? text(block.rawInput, 'agentThreadId') : undefined
    return block.type === 'tool' && kind !== undefined && thread !== undefined ? [{ tool: block, index, kind, thread }] : []
  })
  return activity.flatMap(({ tool, index, kind, thread }) => {
    if (kind !== 'started') return []
    const finish = activity.find((other) => other.thread === thread && (other.kind === 'completed' || other.kind === 'interrupted'))
    const end = turnEndOf(turnEnds, index)
    const base = {
      id: tool.toolCallId,
      label: tool.title.startsWith(CODEX_START) ? tool.title.slice(CODEX_START.length) : tool.title,
      description: '',
      background: false,
      startedAt: tool.startedAt,
      steps: 0,
      tokens: null,
      report: null,
      anchor: `tool:${tool.toolCallId}`,
      session: false,
    }
    const done = (state: SubagentState, endedAt: string | null): SubagentEntry => ({ ...base, state, endedAt, durationMs: endedAt === null ? null : Math.max(0, Date.parse(endedAt) - Date.parse(tool.startedAt)) })
    if (finish !== undefined) return [done(finish.kind === 'interrupted' ? 'stopped' : 'done', finish.tool.startedAt)]
    const shut = closing(end, false)
    return [done(shut.state, shut.endedAt)]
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
