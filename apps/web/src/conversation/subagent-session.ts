import type { AgentWork, SubagentEntry } from './agent-work.ts'
import type { Block, ConversationState } from './reducer.ts'

export interface SubagentSession {
  readonly entry: SubagentEntry
  readonly state: ConversationState
}

const HANDBACK = 'SubagentHandback'

function promptOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const prompt = (input as Record<string, unknown>)['prompt']
  return typeof prompt === 'string' && prompt !== '' ? prompt : undefined
}

function textOf(output: string): string {
  try {
    const parsed: unknown = JSON.parse(output)
    if (Array.isArray(parsed)) {
      const texts = parsed.flatMap((part: unknown) => (typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string' ? [part.text] : []))
      if (texts.length > 0) return texts.join('\n\n')
    }
  } catch {
    return output
  }
  return output
}

export function subagentOwner(blocks: readonly Block[], anchor: string): string | null {
  const [kind, ...rest] = anchor.split(':')
  const id = rest.join(':')
  const block = blocks.find((candidate) => (kind === 'tool' && candidate.type === 'tool' && candidate.toolCallId === id) || (kind === 'assistant' && candidate.type === 'assistant' && candidate.messageId === id))
  const parent = block !== undefined && 'parent' in block ? block.parent : undefined
  return parent !== undefined && blocks.some((candidate) => candidate.type === 'tool' && candidate.toolCallId === parent) ? parent : null
}

function descendants(blocks: readonly Block[], id: string): { inside: Block[]; tools: Set<string> } {
  const tools = new Set([id])
  const inside = new Set<Block>()
  for (let grew = true; grew;) {
    grew = false
    for (const block of blocks) {
      const parent = 'parent' in block ? block.parent : undefined
      if (inside.has(block) || parent === undefined || !tools.has(parent)) continue
      inside.add(block)
      grew = true
      if (block.type === 'tool') tools.add(block.toolCallId)
    }
  }
  return { inside: blocks.filter((block) => inside.has(block)), tools }
}

export function subagentSession(state: ConversationState, work: AgentWork, id: string): SubagentSession | null {
  const { blocks } = state
  const entry = work.subagents.find((candidate) => candidate.id === id)
  const task = blocks.find((block) => block.type === 'tool' && block.toolCallId === id)
  if (entry === undefined || task?.type !== 'tool') return null
  const { inside, tools } = descendants(blocks, id)
  const own = inside.filter((block) => !(block.type === 'tool' && block.title === HANDBACK && block.parent === id))
  const prompt = promptOf(task.rawInput) ?? (entry.description === '' ? undefined : entry.description)
  const fallback = !entry.background && (task.status === 'completed' || task.status === 'failed') && task.output !== '' ? textOf(task.output) : null
  const report = entry.report ?? fallback
  const opening: Block[] = prompt === undefined ? [] : [{ type: 'user', id: `prompt:${id}`, text: prompt, at: task.startedAt }]
  const closing: Block[] = report === null ? [] : [{ type: 'assistant', messageId: `report:${id}`, text: report, streaming: false }]
  return {
    entry,
    state: {
      blocks: [...opening, ...own, ...closing],
      turnEnds: [],
      lastSeq: state.lastSeq,
      run: entry.state === 'running' ? { state: 'running', since: entry.startedAt } : { state: 'idle', stopReason: null },
      permissions: state.permissions.filter((permission) => permission.toolCallId !== null && tools.has(permission.toolCallId)),
      title: null,
      usage: null,
      commands: [],
      synced: state.synced,
      syncs: state.syncs,
    },
  }
}
