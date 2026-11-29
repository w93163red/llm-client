import type { EventDraft, SubagentEventsResponse, ToolKind, ToolTerminal, TranscriptEvent } from '@mishu/protocol'
import { z } from 'zod'
import type { AgentRegistry } from './agents.ts'
import { readCodexAppServer } from './codex-app-server.ts'
import { previewOutput } from './preview.ts'
import { SessionError } from './session-error.ts'
import type { SessionService } from './sessions.ts'

const Started = z.object({ activityKind: z.literal('started'), agentThreadId: z.string().min(1) })
const Source = z.object({ subAgent: z.object({ thread_spawn: z.object({ parent_thread_id: z.string() }) }) })
const ErrorMessage = z.object({ message: z.string() })
const TextBlock = z.object({ type: z.enum(['text', 'inputText', 'input_text']), text: z.string() })
const TextBlocks = z.array(TextBlock.nullable().catch(null)).nullish()
const Turn = z.object({
  startedAt: z.number().nullish(), completedAt: z.number().nullish(), status: z.enum(['completed', 'interrupted', 'failed', 'inProgress']),
  error: ErrorMessage.nullish(), items: z.array(z.unknown()),
})
const Thread = z.object({
  id: z.string(), parentThreadId: z.string().nullish(), source: z.unknown().optional(), createdAt: z.number(), turns: z.array(Turn),
})
const Tool = z.object({ status: z.string(), durationMs: z.number().nonnegative().nullish() })
const Payload = z.discriminatedUnion('type', [
  z.object({ type: z.literal('userMessage'), content: TextBlocks }),
  z.object({ type: z.literal(['agentMessage', 'plan']), text: z.string() }),
  z.object({ type: z.literal('reasoning'), summary: z.array(z.string()) }),
  Tool.extend({ type: z.literal('commandExecution'), command: z.string(), cwd: z.string(), aggregatedOutput: z.string().nullish(), exitCode: z.number().int().nullish() }),
  Tool.extend({ type: z.literal('fileChange'), changes: z.array(z.object({ path: z.string(), diff: z.string() })) }),
  Tool.extend({ type: z.literal('mcpToolCall'), server: z.string(), tool: z.string(), arguments: z.unknown().optional(), result: z.object({ content: TextBlocks, structuredContent: z.unknown().optional() }).nullish(), error: ErrorMessage.nullish() }),
  Tool.extend({ type: z.literal('dynamicToolCall'), tool: z.string(), arguments: z.unknown().optional(), contentItems: TextBlocks }),
  Tool.extend({ type: z.literal('collabAgentToolCall'), tool: z.string(), prompt: z.string().nullish(), agentsStates: z.unknown() }),
  z.object({ type: z.literal('functionCallOutput'), name: z.string(), output: z.union([z.string(), TextBlocks]) }),
  z.object({ type: z.literal('webSearch'), query: z.string() }),
  z.object({ type: z.literal('imageView'), path: z.string() }),
])
const Item = z.intersection(Payload, z.object({ id: z.string().min(1), startedAtMs: z.number().nullish(), completedAtMs: z.number().nullish() }))
type Item = z.infer<typeof Item>

function blockText(blocks: z.infer<typeof TextBlocks>): string {
  return blocks?.flatMap((block) => block ? [block.text] : []).join('\n') ?? ''
}

function itemEvents(item: Item): EventDraft[] {
  const id = item.id
  function tool(title: string, toolKind: ToolKind, rawInput: unknown, output: string, terminal?: ToolTerminal): EventDraft[] {
    const status = 'status' in item ? item.status : 'completed'
    const active = status === 'inProgress'
    const ok = status === 'completed' && (terminal?.exit?.code ?? 0) === 0
    const durationMs = ('durationMs' in item ? item.durationMs : undefined) ?? Math.max(0, (item.completedAtMs ?? 0) - (item.startedAtMs ?? item.completedAtMs ?? 0))
    return [
      { kind: 'tool.start', toolCallId: id, title, toolKind, rawInput },
      { kind: 'tool.update', toolCallId: id, status: active ? 'in_progress' : ok ? 'completed' : 'failed', content: [], ...(active && !terminal ? { output } : {}), ...(terminal ? { terminal } : {}) },
      ...(active ? [] : [{ kind: 'tool.end' as const, toolCallId: id, ok, ...(terminal ? previewOutput(output) : { output, fullOutputLength: output.length }), durationMs }]),
    ]
  }
  switch (item.type) {
    case 'userMessage': return [{ kind: 'user', id, text: blockText(item.content), images: [] }]
    case 'agentMessage':
    case 'plan': return [{ kind: 'assistant', messageId: id, text: item.text }]
    case 'reasoning': return item.summary.length ? [{ kind: 'reasoning.delta', messageId: id, text: item.summary.join('\n\n') }] : []
    case 'commandExecution': {
      const data = item.aggregatedOutput ?? ''
      return tool('Run command', 'execute', { command: item.command, cwd: item.cwd }, data, { id, data, ...(item.exitCode == null ? {} : { exit: { code: item.exitCode, signal: null } }) })
    }
    case 'fileChange':
      return tool('Edit files', 'edit', { path: item.changes.map((change) => change.path).join(', ') }, item.changes.map((change) => `${change.path}\n${change.diff}`).join('\n\n'))
    case 'mcpToolCall': {
      const structured = item.result?.structuredContent
      const output = item.error?.message ?? (blockText(item.result?.content) || (structured == null ? '' : JSON.stringify(structured)))
      return tool(`${item.server}/${item.tool}`, 'other', item.arguments, output)
    }
    case 'dynamicToolCall': return tool(item.tool, 'other', item.arguments, blockText(item.contentItems))
    case 'collabAgentToolCall': return tool(item.tool, 'other', { description: item.prompt }, JSON.stringify(item.agentsStates ?? {}))
    case 'functionCallOutput': return tool(item.name, 'other', {}, typeof item.output === 'string' ? item.output : blockText(item.output))
    case 'webSearch': return tool('Web search', 'search', { query: item.query }, '')
    case 'imageView': return tool('View image', 'read', { path: item.path }, '')
  }
}

export function subagentTranscript(raw: unknown, childId: string, parentId: string): TranscriptEvent[] {
  const { thread } = z.object({ thread: Thread }).parse(raw)
  const legacySource = Source.safeParse(thread.source)
  const actualParent = thread.parentThreadId ?? (legacySource.success ? legacySource.data.subAgent.thread_spawn.parent_thread_id : undefined)
  if (thread.id !== childId || actualParent !== parentId) throw new SessionError('not-found', 'no such child thread in this session')
  const events: TranscriptEvent[] = []
  const append = (event: EventDraft, at: number): void => { events.push({ ...event, seq: events.length + 1, ts: new Date(at).toISOString() }) }
  for (const turn of thread.turns) {
    const start = (turn.startedAt ?? thread.createdAt) * 1000
    const end = turn.completedAt == null ? start : turn.completedAt * 1000
    append({ kind: 'status', status: { state: 'running' } }, start)
    for (const rawItem of turn.items) {
      const item = Item.safeParse(rawItem)
      if (!item.success) continue
      for (const event of itemEvents(item.data)) append(event, (event.kind === 'tool.end' ? item.data.completedAtMs : undefined) ?? item.data.startedAtMs ?? start)
    }
    if (turn.error) append({ kind: 'error', source: 'agent', message: turn.error.message }, end)
    if (turn.status !== 'inProgress') append({ kind: 'status', status: { state: 'idle', stopReason: turn.status === 'completed' ? 'end_turn' : turn.status === 'failed' ? 'failed' : 'cancelled' } }, end)
  }
  return events
}

export async function codexSubagentEvents(agents: AgentRegistry, sessions: SessionService, id: string, toolCallId: string): Promise<SubagentEventsResponse> {
  const session = sessions.get(id)
  if (session?.agent !== 'codex' || !session.agentSessionId) throw new SessionError('not-found', 'no such Codex session')
  for (const event of sessions.events(id)) {
    if ((event.kind !== 'tool.start' && event.kind !== 'tool.update') || event.toolCallId !== toolCallId) continue
    const activity = Started.safeParse(event.rawInput)
    if (!activity.success) continue
    const childId = activity.data.agentThreadId
    const response = await readCodexAppServer(agents, 'thread/read', { threadId: childId, includeTurns: true })
    return { events: subagentTranscript(response, childId, session.agentSessionId) }
  }
  throw new SessionError('not-found', 'no such child thread in this session')
}
