import { delegationOf } from '../sessions/comms.ts'
import { isBackgroundShell, isRunning, summarizeTool } from './derive.ts'
import type { AssistantBlock, PlanBlock, ReasoningBlock, ToolBlock } from './reducer.ts'
import type { TimelineBlock } from './reviews.ts'

export type ProcessBlock = ReasoningBlock | ToolBlock | PlanBlock
export type WorkStep = ProcessBlock | AssistantBlock

export interface WorkGroup {
  readonly key: string
  readonly steps: readonly WorkStep[]
}

export type Segment =
  | { readonly kind: 'block'; readonly block: Exclude<TimelineBlock, ProcessBlock> }
  | { readonly kind: 'work'; readonly group: WorkGroup }

export const NARRATION_CHARS = 300

export function isNarration(block: AssistantBlock): boolean {
  const text = block.text.trim()
  return text.length <= NARRATION_CHARS && !text.includes('\n\n') && !text.includes('```')
}

function isProcess(block: TimelineBlock): block is ProcessBlock {
  return block.type === 'tool' || block.type === 'reasoning' || block.type === 'plan'
}

function isDelegation(block: ProcessBlock): boolean {
  return block.type === 'tool' && delegationOf(block) !== null
}

function keyOf(step: ProcessBlock, position: number): string {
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
  blocks.forEach((block, position) => {
    if (isProcess(block) && isDelegation(block)) {
      closeGroup()
      segments.push({ kind: 'work', group: { key: keyOf(block, position), steps: [block] } })
      return
    }
    if (isProcess(block)) {
      if (steps.length === 0) key = keyOf(block, position)
      steps.push(...narration, block)
      narration = []
      return
    }
    if (block.type === 'assistant' && steps.length > 0 && isNarration(block)) {
      narration.push(block)
      return
    }
    closeGroup()
    segments.push({ kind: 'block', block })
  })
  closeGroup()
  return segments
}

export function workTools(group: WorkGroup): ToolBlock[] {
  return group.steps.filter((step): step is ToolBlock => step.type === 'tool')
}

export interface WorkStatus {
  readonly waiting: boolean
  readonly failed: number
  readonly live: boolean
}

export function workStatus(group: WorkGroup, waiting: ReadonlySet<string | null>, runActive: boolean): WorkStatus {
  const tools = workTools(group)
  const streaming = group.steps.some((step) => step.type === 'reasoning' && step.streaming)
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

function toolCount(tool: ToolBlock): { id: string; make: Count['noun'] } {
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
      const { id, make } = toolCount(step)
      add(id, make)
    }
  }
  const parts = [...counts.values()].map(({ noun, n }) => noun(n))
  const line = parts.join(', ')
  return line === '' ? 'Worked' : `${line.charAt(0).toUpperCase()}${line.slice(1)}`
}

export function currentStep(group: WorkGroup): string {
  const last = group.steps.findLast((step) => step.type !== 'assistant')
  if (last === undefined) return ''
  if (last.type === 'reasoning') return 'Thinking'
  if (last.type === 'plan') return 'Updating the plan'
  const summary = summarizeTool(last)
  const title = last.title === '' ? last.toolKind : last.title
  return summary.kind === 'none' ? title : `${title} ${summary.text}`
}

export function groupHolding(segments: readonly Segment[], anchor: string): string | null {
  for (const segment of segments) {
    if (segment.kind !== 'work') continue
    const found = segment.group.steps.some((step) =>
      (step.type === 'tool' && anchor === `tool:${step.toolCallId}`) ||
      (step.type === 'reasoning' && anchor === `reasoning:${step.messageId}`) ||
      (step.type === 'assistant' && anchor === `assistant:${step.messageId}`),
    )
    if (found) return segment.group.key
  }
  return null
}
