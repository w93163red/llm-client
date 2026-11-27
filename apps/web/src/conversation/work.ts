import { delegationOf } from '../sessions/comms.ts'
import { isBackgroundShell, isRunning, summarizeTool } from './derive.ts'
import type { AssistantBlock, PlanBlock, ReasoningBlock, ToolBlock } from './reducer.ts'
import type { TimelineBlock } from './reviews.ts'

export interface SubagentStep {
  readonly type: 'subagent'
  readonly task: ToolBlock
  readonly steps: readonly WorkStep[]
}

export type ProcessBlock = ReasoningBlock | ToolBlock | PlanBlock | SubagentStep
export type WorkStep = ProcessBlock | AssistantBlock
export type Leaf = Exclude<WorkStep, SubagentStep>
type Item = TimelineBlock | SubagentStep

export interface WorkGroup {
  readonly key: string
  readonly steps: readonly WorkStep[]
}

export type Segment =
  | { readonly kind: 'block'; readonly block: Exclude<Item, ProcessBlock> }
  | { readonly kind: 'work'; readonly group: WorkGroup }

export const NARRATION_CHARS = 300

export function isNarration(block: AssistantBlock): boolean {
  const text = block.text.trim()
  return text.length <= NARRATION_CHARS && !text.includes('\n\n') && !text.includes('```')
}

function inputField(tool: ToolBlock, key: string): string | undefined {
  const input = tool.rawInput
  if (typeof input !== 'object' || input === null) return undefined
  const value = (input as Record<string, unknown>)[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function isSubagentTool(tool: ToolBlock): boolean {
  return inputField(tool, 'subagent_type') !== undefined || (tool.toolKind === 'think' && (tool.title === 'Task' || tool.title === 'Agent' || tool.title === 'subagent'))
}

export function subagentLabel(tool: ToolBlock): string {
  return inputField(tool, 'subagent_type') ?? inputField(tool, 'agent') ?? 'Subagent'
}

function isProcess(item: Item): item is ProcessBlock {
  return item.type === 'tool' || item.type === 'reasoning' || item.type === 'plan' || item.type === 'subagent'
}

function isStep(block: TimelineBlock): block is ProcessBlock & TimelineBlock | AssistantBlock {
  return block.type === 'tool' || block.type === 'reasoning' || block.type === 'plan' || block.type === 'assistant'
}

export function nestSubagents(blocks: readonly TimelineBlock[]): Item[] {
  const tools = new Set(blocks.flatMap((block) => (block.type === 'tool' ? [block.toolCallId] : [])))
  const kids = new Map<string, TimelineBlock[]>()
  const top: TimelineBlock[] = []
  for (const block of blocks) {
    const parent = 'parent' in block ? block.parent : undefined
    const own = block.type === 'tool' ? block.toolCallId : undefined
    if (parent === undefined || parent === own || !tools.has(parent)) top.push(block)
    else kids.set(parent, [...(kids.get(parent) ?? []), block])
  }
  const build = (block: TimelineBlock): Item => {
    if (block.type !== 'tool' || !(kids.has(block.toolCallId) || isSubagentTool(block))) return block
    const steps = (kids.get(block.toolCallId) ?? []).filter(isStep).map((child) => build(child) as WorkStep)
    return { type: 'subagent', task: block, steps }
  }
  return top.map(build)
}

function isDelegation(item: ProcessBlock): boolean {
  return item.type === 'tool' && delegationOf(item) !== null
}

function keyOf(step: ProcessBlock, position: number): string {
  if (step.type === 'subagent') return `tool:${step.task.toolCallId}`
  if (step.type === 'tool') return `tool:${step.toolCallId}`
  if (step.type === 'reasoning') return `reasoning:${step.messageId}`
  return `plan:${String(position)}`
}

export function segmentBlocks(blocks: readonly TimelineBlock[]): Segment[] {
  const segments: Segment[] = []
  let steps: WorkStep[] = []
  let key = ''
  let narration: AssistantBlock[] = []
  const closeGroup = () => {
    if (steps.length > 0) segments.push({ kind: 'work', group: { key, steps } })
    for (const text of narration) segments.push({ kind: 'block', block: text })
    steps = []
    narration = []
  }
  nestSubagents(blocks).forEach((item, position) => {
    if (isProcess(item) && isDelegation(item)) {
      closeGroup()
      segments.push({ kind: 'work', group: { key: keyOf(item, position), steps: [item] } })
      return
    }
    if (isProcess(item)) {
      if (steps.length === 0) key = keyOf(item, position)
      steps.push(...narration, item)
      narration = []
      return
    }
    if (item.type === 'assistant' && steps.length > 0 && isNarration(item)) {
      narration.push(item)
      return
    }
    closeGroup()
    segments.push({ kind: 'block', block: item })
  })
  closeGroup()
  return segments
}

export function subagentGroup(step: SubagentStep): WorkGroup {
  return { key: `sub:${step.task.toolCallId}`, steps: step.steps }
}

export function* leaves(steps: readonly WorkStep[]): Generator<Leaf> {
  for (const step of steps) {
    if (step.type === 'subagent') {
      yield step.task
      yield* leaves(step.steps)
    } else yield step
  }
}

export function workTools(group: WorkGroup): ToolBlock[] {
  return [...leaves(group.steps)].filter((step): step is ToolBlock => step.type === 'tool')
}

export interface WorkStatus {
  readonly waiting: boolean
  readonly failed: number
  readonly live: boolean
}

export function workStatus(group: WorkGroup, waiting: ReadonlySet<string | null>, runActive: boolean): WorkStatus {
  const all = [...leaves(group.steps)]
  const tools = all.filter((step): step is ToolBlock => step.type === 'tool')
  const streaming = all.some((step) => step.type === 'reasoning' && step.streaming)
  const running = tools.some((tool) => isRunning(tool) && !isBackgroundShell(tool))
  return {
    waiting: tools.some((tool) => waiting.has(tool.toolCallId)),
    failed: tools.filter((tool) => tool.status === 'failed').length,
    live: runActive && (streaming || running),
  }
}

interface Count {
  readonly noun: (n: number) => string
  n: number
}

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`

function toolCount(tool: ToolBlock): { id: string; make: Count['noun'] } | null {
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
    else if (step.type === 'subagent') add('subagent', (n) => `ran ${plural(n, 'subagent', 'subagents')}`)
    else if (step.type === 'tool') {
      const counted = toolCount(step)
      if (counted !== null) add(counted.id, counted.make)
    }
  }
  const parts = [...counts.values()].map(({ noun, n }) => noun(n))
  const line = parts.join(', ')
  return line === '' ? 'Worked' : `${line.charAt(0).toUpperCase()}${line.slice(1)}`
}

function toolLine(tool: ToolBlock): string {
  const summary = summarizeTool(tool)
  const title = tool.title === '' ? tool.toolKind : tool.title
  return summary.kind === 'none' || title.includes(summary.text) ? title : `${title} ${summary.text}`
}

export function currentStep(group: WorkGroup): string {
  const last = group.steps.findLast((step) => step.type !== 'assistant')
  if (last === undefined) return ''
  if (last.type === 'reasoning') return 'Thinking'
  if (last.type === 'plan') return 'Updating the plan'
  if (last.type === 'subagent') {
    const inner = currentStep(subagentGroup(last))
    return inner === '' ? toolLine(last.task) : `${subagentLabel(last.task)}: ${inner}`
  }
  return toolLine(last)
}

function pathWithin(steps: readonly WorkStep[], anchor: string): string[] | null {
  for (const step of steps) {
    if (step.type === 'subagent') {
      if (anchor === `tool:${step.task.toolCallId}`) return []
      const inner = pathWithin(step.steps, anchor)
      if (inner !== null) return [subagentGroup(step).key, ...inner]
      continue
    }
    if (
      (step.type === 'tool' && anchor === `tool:${step.toolCallId}`) ||
      (step.type === 'reasoning' && anchor === `reasoning:${step.messageId}`) ||
      (step.type === 'assistant' && anchor === `assistant:${step.messageId}`)
    ) return []
  }
  return null
}

export function groupsHolding(segments: readonly Segment[], anchor: string): string[] | null {
  for (const segment of segments) {
    if (segment.kind !== 'work') continue
    const inner = pathWithin(segment.group.steps, anchor)
    if (inner !== null) return [segment.group.key, ...inner]
  }
  return null
}
