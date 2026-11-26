import type { SessionUpdate } from '@agentclientprotocol/sdk'
import type { Turn } from './turn.ts'
import type { PiEventOf, PiEventType, PiStreamEventOf, PiStreamEventType } from './pi.ts'
import { describeTool, outputOf } from './tools.ts'

type UpdateKind = SessionUpdate['sessionUpdate']

interface Row<E> {
  readonly emits: readonly UpdateKind[]
  readonly why?: string
  readonly handle: (event: E, turn: Turn) => SessionUpdate[]
}

function ignored(why: string): Row<unknown> {
  return { emits: [], why, handle: () => [] }
}

const emits = <E>(kinds: readonly UpdateKind[], handle: Row<E>['handle']): Row<E> => ({ emits: kinds, handle })

type StreamTable = { readonly [T in PiStreamEventType]: Row<PiStreamEventOf<T>> }
type EventTable = { readonly [T in PiEventType]: Row<PiEventOf<T>> }

export const STREAM_EVENTS: StreamTable = {
  start: ignored('the message_start event already began the message'),
  text_start: ignored('the first text_delta carries the text'),
  text_delta: emits(['agent_message_chunk'], (event, turn) =>
    event.delta === '' ? [] : [{ sessionUpdate: 'agent_message_chunk', messageId: turn.messageId(event.contentIndex), content: { type: 'text', text: event.delta } }],
  ),
  text_end: ignored('the deltas already carried the whole text'),
  thinking_start: ignored('the first thinking_delta carries the text'),
  thinking_delta: emits(['agent_thought_chunk'], (event, turn) =>
    event.delta === '' ? [] : [{ sessionUpdate: 'agent_thought_chunk', messageId: turn.thoughtId(event.contentIndex), content: { type: 'text', text: event.delta } }],
  ),
  thinking_end: ignored('the deltas already carried the whole thought'),
  toolcall_start: ignored('tool_execution_start announces the call once Pi runs it'),
  toolcall_delta: ignored('tool_execution_start announces the call once Pi runs it'),
  toolcall_end: ignored('tool_execution_start announces the call once Pi runs it'),
  done: ignored('message_end carries the finished message'),
  error: ignored('message_end carries the failed message, and the turn reports it'),
}

const streamRow = <T extends PiStreamEventType>(type: T): Row<PiStreamEventOf<T>> => STREAM_EVENTS[type]

function streamUpdates(event: PiEventOf<'message_update'>, turn: Turn): SessionUpdate[] {
  const stream = event.assistantMessageEvent
  return streamRow(stream.type).handle(stream, turn)
}

export const PI_EVENTS: EventTable = {
  agent_start: ignored('session/prompt starts the turn on the ACP side'),
  agent_end: ignored('Pi may still retry or continue after it; agent_settled is the end'),
  turn_start: ignored('a model request begins; nothing to show yet'),
  turn_end: emits(['usage_update'], (_event, turn) => {
    const usage = turn.usage()
    return usage === undefined ? [] : [{ sessionUpdate: 'usage_update', used: usage.used, size: usage.size, cost: { amount: usage.cost, currency: 'USD' } }]
  }),
  message_start: emits([], (event, turn) => {
    if (event.message.role === 'assistant') turn.beginAssistant()
    return []
  }),
  message_update: emits(['agent_message_chunk', 'agent_thought_chunk'], streamUpdates),
  message_end: emits([], (event, turn) => {
    if (event.message.role === 'assistant') turn.endAssistant(event.message)
    return []
  }),
  tool_execution_start: emits(['tool_call'], (event, turn) => {
    const { title, kind, content } = describeTool({ id: event.toolCallId, name: event.toolName, input: event.args }, turn.cwd, turn.reader)
    turn.rememberEdits(event.toolCallId, content)
    return [{ sessionUpdate: 'tool_call', toolCallId: event.toolCallId, title, kind, status: 'pending', rawInput: event.args }]
  }),
  tool_execution_update: emits(['tool_call_update'], (event) => {
    const { content } = outputOf(event.partialResult)
    return content.length === 0 ? [] : [{ sessionUpdate: 'tool_call_update', toolCallId: event.toolCallId, status: 'in_progress', content }]
  }),
  tool_execution_end: emits(['tool_call_update'], (event, turn) => {
    const output = outputOf(event.result)
    const edits = event.isError ? [] : turn.edits(event.toolCallId)
    return [
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: event.toolCallId,
        status: event.isError ? 'failed' : 'completed',
        content: [...edits, ...output.content],
        rawOutput: output.text,
      },
    ]
  }),
  agent_settled: emits([], (event, turn) => {
    turn.settle(event.aborted)
    return []
  }),
  thinking_level_changed: emits(['config_option_update'], (_event, turn) => [{ sessionUpdate: 'config_option_update', configOptions: turn.options() }]),
  session_info_changed: emits(['session_info_update'], (event) => (event.name === undefined ? [] : [{ sessionUpdate: 'session_info_update', title: event.name }])),
  queue_update: ignored('Mishu sends a prompt only to an idle session, so nothing queues'),
  compaction_start: ignored('Pi compacts the context by itself and the turn goes on'),
  compaction_end: ignored('Pi compacts the context by itself and the turn goes on'),
  entry_appended: ignored('the saved session is read back by session/load'),
  auto_retry_start: ignored('Pi retries a failing model request by itself; the last failure ends the turn'),
  auto_retry_end: ignored('Pi retries a failing model request by itself; the last failure ends the turn'),
  summarization_retry_scheduled: ignored('a compaction detail'),
  summarization_retry_attempt_start: ignored('a compaction detail'),
  summarization_retry_finished: ignored('a compaction detail'),
  bash_execution_update: ignored('it reports the user-typed ! command of Pi\'s own terminal, which Mishu has no way to send'),
}

const eventRow = <T extends PiEventType>(type: T): Row<PiEventOf<T>> => PI_EVENTS[type]

export function updatesFor(event: PiEventOf<PiEventType>, turn: Turn): SessionUpdate[] {
  return eventRow(event.type).handle(event, turn)
}
