import type { AgentWork, SubagentEntry } from './agent-work.ts'
import type { ConversationView, Item } from './items.ts'

export interface SubagentSession {
  readonly entry: SubagentEntry
  readonly state: ConversationView
}

interface Owned {
  readonly type: string
  readonly parent?: string
  readonly toolCallId?: string
  readonly messageId?: string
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

export function subagentOwner(entries: readonly Owned[], anchor: string): string | null {
  const [kind, ...rest] = anchor.split(':')
  const id = rest.join(':')
  const found = entries.find((candidate) => (kind === 'tool' && candidate.type === 'tool' && candidate.toolCallId === id) || (kind === 'assistant' && candidate.type === 'assistant' && candidate.messageId === id))
  const parent = found?.parent
  return parent !== undefined && entries.some((candidate) => candidate.type === 'tool' && candidate.toolCallId === parent) ? parent : null
}

function descendants(items: readonly Item[], id: string): { inside: Item[]; tools: Set<string> } {
  const tools = new Set([id])
  const inside = new Set<Item>()
  for (let grew = true; grew;) {
    grew = false
    for (const item of items) {
      const parent = 'parent' in item ? item.parent : undefined
      if (inside.has(item) || parent === undefined || !tools.has(parent)) continue
      inside.add(item)
      grew = true
      if (item.type === 'tool') tools.add(item.toolCallId)
    }
  }
  return { inside: items.filter((item) => inside.has(item)), tools }
}

export function subagentSession(state: ConversationView, work: AgentWork, id: string): SubagentSession | null {
  const { items } = state
  const entry = work.subagents.find((candidate) => candidate.id === id)
  const task = items.find((item) => item.type === 'tool' && item.toolCallId === id)
  if (entry === undefined || task?.type !== 'tool') return null
  const { inside, tools } = descendants(items, id)
  const own = inside.filter((item) => !(item.type === 'tool' && item.title === HANDBACK && item.parent === id))
  const prompt = promptOf(task.rawInput) ?? (entry.description === '' ? undefined : entry.description)
  const fallback = !entry.background && (task.status === 'completed' || task.status === 'failed') && task.output !== '' ? textOf(task.output) : null
  const report = entry.report ?? fallback
  const opening: Item[] = prompt === undefined ? [] : [{ type: 'user', id: `prompt:${id}`, text: prompt, at: task.startedAt }]
  const closing: Item[] = report === null ? [] : [{ type: 'assistant', key: `report:${id}`, messageId: `report:${id}`, text: report, streaming: false }]
  return {
    entry,
    state: {
      items: [...opening, ...own, ...closing],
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
