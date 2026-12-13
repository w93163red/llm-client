import { delegationOf } from '../sessions/comms.ts'
import { isBackgroundShell, isRunning, summarizeTool } from './derive.ts'
import type { ToolLike } from './derive.ts'
import type { AssistantItem, PlanItem, ReasoningItem, ToolItem } from './items.ts'
import type { TimelineItem } from './reviews.ts'

export interface SubagentStep {
  readonly type: 'subagent'
  readonly task: ToolItem
  readonly steps: readonly WorkStep[]
}

export type ProcessStep = ReasoningItem | ToolItem | PlanItem | SubagentStep
export type WorkStep = ProcessStep | AssistantItem
export type Leaf = Exclude<WorkStep, SubagentStep>
type Nested = TimelineItem | SubagentStep

export interface WorkGroup {
  readonly key: string
  readonly steps: readonly ProcessStep[]
}

export type Segment =
  | { readonly kind: 'item'; readonly item: Exclude<Nested, ProcessStep> }
  | { readonly kind: 'work'; readonly group: WorkGroup }

function inputField(tool: Pick<ToolLike, 'rawInput'>, key: string): string | undefined {
  const input = tool.rawInput
  if (typeof input !== 'object' || input === null) return undefined
  const value = (input as Record<string, unknown>)[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

type ToolFields = Pick<ToolLike, 'rawInput' | 'toolKind' | 'title'>

export function isSubagentTool(tool: ToolFields): boolean {
  if (inputField(tool, 'activityKind') === 'started' && inputField(tool, 'agentThreadId') !== undefined) return true
  return inputField(tool, 'subagent_type') !== undefined || (tool.toolKind === 'think' && (tool.title === 'Task' || tool.title === 'Agent' || tool.title === 'subagent'))
}

export function subagentLabel(tool: Pick<ToolLike, 'rawInput'>): string {
  return inputField(tool, 'subagent_type') ?? inputField(tool, 'agent') ?? 'Subagent'
}

function isProcess(item: Nested): item is ProcessStep {
  return item.type === 'tool' || item.type === 'reasoning' || item.type === 'plan' || item.type === 'subagent'
}

function isStep(item: TimelineItem): item is Extract<TimelineItem, { type: 'tool' | 'reasoning' | 'plan' | 'assistant' }> {
  return item.type === 'tool' || item.type === 'reasoning' || item.type === 'plan' || item.type === 'assistant'
}

export function nestSubagents(timeline: readonly TimelineItem[]): Nested[] {
  const tools = new Set(timeline.flatMap((item) => (item.type === 'tool' ? [item.toolCallId] : [])))
  const kids = new Map<string, TimelineItem[]>()
  const top: TimelineItem[] = []
  for (const item of timeline) {
    const parent = 'parent' in item ? item.parent : undefined
    const own = item.type === 'tool' ? item.toolCallId : undefined
    if (parent === undefined || parent === own || !tools.has(parent)) top.push(item)
    else kids.set(parent, [...(kids.get(parent) ?? []), item])
  }
  const build = (item: TimelineItem): Nested => {
    if (item.type !== 'tool' || !(kids.has(item.toolCallId) || isSubagentTool(item))) return item
    const steps = (kids.get(item.toolCallId) ?? []).filter(isStep).map((child) => build(child) as WorkStep)
    return { type: 'subagent', task: item, steps }
  }
  return top.map(build)
}

function isOwnRow(item: ProcessStep): boolean {
  return item.type === 'subagent' || (item.type === 'tool' && delegationOf(item) !== null)
}

function keyOf(step: ProcessStep, position: number): string {
  if (step.type === 'subagent') return `tool:${step.task.toolCallId}`
  if (step.type === 'tool') return `tool:${step.toolCallId}`
  if (step.type === 'reasoning') return `reasoning:${step.messageId}`
  return `plan:${String(position)}`
}

export function segmentItems(timeline: readonly TimelineItem[]): Segment[] {
  const segments: Segment[] = []
  let steps: ProcessStep[] = []
  let key = ''
  const closeGroup = () => {
    if (steps.length > 0) segments.push({ kind: 'work', group: { key, steps } })
    steps = []
  }
  nestSubagents(timeline).forEach((item, position) => {
    if (isProcess(item) && isOwnRow(item)) {
      closeGroup()
      segments.push({ kind: 'work', group: { key: keyOf(item, position), steps: [item] } })
      return
    }
    if (isProcess(item)) {
      if (steps.length === 0) key = keyOf(item, position)
      steps.push(item)
      return
    }
    closeGroup()
    segments.push({ kind: 'item', item })
  })
  closeGroup()
  return segments
}

export interface WorkStatus {
  readonly waiting: boolean
  readonly failed: boolean
  readonly live: boolean
}

export function workStatus(group: WorkGroup, waiting: ReadonlySet<string | null>, runActive: boolean): WorkStatus {
  const all = group.steps.map((step) => step.type === 'subagent' ? step.task : step)
  const tools = all.filter((step): step is ToolItem => step.type === 'tool')
  const streaming = all.some((step) => step.type === 'reasoning' && step.streaming)
  const running = tools.some((tool) => isRunning(tool) && !isBackgroundShell(tool))
  return {
    waiting: tools.some((tool) => waiting.has(tool.toolCallId)),
    failed: tools.at(-1)?.status === 'failed',
    live: runActive && (streaming || running),
  }
}

interface Count {
  readonly noun: (n: number) => string
  n: number
}

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`

function toolCount(tool: ToolItem): { id: string; make: Count['noun'] } | null {
  const activity = inputField(tool, 'activityKind')
  if (activity !== undefined) return activity === 'started' ? { id: 'subagent', make: (n) => `ran ${plural(n, 'subagent', 'subagents')}` } : null
  if (tool.title === 'SubagentHandback') return null
  if (delegationOf(tool) !== null) return { id: 'delegate', make: (n) => `delegated ${plural(n, 'task', 'tasks')}` }
  switch (tool.toolKind) {
    case 'read': return { id: 'read', make: (n) => `read ${plural(n, 'file', 'files')}` }
    case 'edit': return { id: 'edit', make: (n) => `edited ${plural(n, 'file', 'files')}` }
    case 'delete': return { id: 'delete', make: (n) => `deleted ${plural(n, 'file', 'files')}` }
    case 'move': return { id: 'move', make: (n) => `moved ${plural(n, 'file', 'files')}` }
    case 'search': return { id: 'search', make: (n) => `ran ${plural(n, 'search', 'searches')}` }
    case 'execute': return { id: 'execute', make: (n) => `ran ${plural(n, 'command', 'commands')}` }
    case 'fetch': return { id: 'fetch', make: (n) => `fetched ${plural(n, 'page', 'pages')}` }
    case 'switch_mode': return { id: 'switch_mode', make: (n) => `switched mode ${plural(n, 'time', 'times')}` }
    case 'think': return { id: 'think', make: () => 'thought' }
    case 'other': return { id: 'other', make: (n) => `used ${plural(n, 'tool', 'tools')}` }
  }
}

export function workSummary(group: WorkGroup): string {
  const counts = new Map<string, Count>()
  const add = (id: string, noun: Count['noun']) => {
    const found = counts.get(id)
    if (found === undefined) counts.set(id, { noun, n: 1 })
    else found.n++
  }
  for (const step of group.steps) {
    if (step.type === 'reasoning') add('think', () => 'thought')
    else if (step.type === 'plan') add('plan', (n) => `updated the plan${n === 1 ? '' : ` ${String(n)} times`}`)
    else if (step.type === 'tool') {
      const counted = toolCount(step)
      if (counted !== null) add(counted.id, counted.make)
    }
  }
  const parts = [...counts.values()].map(({ noun, n }) => noun(n))
  const line = parts.join(', ')
  return line === '' ? 'Worked' : `${line.charAt(0).toUpperCase()}${line.slice(1)}`
}

function toolLine(tool: ToolItem): string {
  const summary = summarizeTool(tool)
  const title = tool.title === '' ? tool.toolKind : tool.title
  return summary.kind === 'none' || title.includes(summary.text) ? title : `${title} ${summary.text}`
}

export function currentStep(group: WorkGroup): string {
  const last = group.steps.at(-1)
  if (last === undefined) return ''
  if (last.type === 'reasoning') return 'Thinking'
  if (last.type === 'plan') return 'Updating the plan'
  return toolLine(last.type === 'subagent' ? last.task : last)
}

function holds(steps: readonly ProcessStep[], anchor: string): boolean {
  for (const step of steps) {
    if (
      (step.type === 'tool' && anchor === `tool:${step.toolCallId}`) ||
      (step.type === 'reasoning' && anchor === `reasoning:${step.messageId}`)
    ) return true
  }
  return false
}

export function groupHolding(segments: readonly Segment[], anchor: string): string | null {
  for (const segment of segments) {
    if (segment.kind === 'work' && holds(segment.group.steps, anchor)) return segment.group.key
  }
  return null
}
