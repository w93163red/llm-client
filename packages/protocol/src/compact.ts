import type { TranscriptEvent, TranscriptEventOf } from './transcript.ts'

type ToolUpdate = TranscriptEventOf<'tool.update'>
type Delta = TranscriptEventOf<'assistant.delta'> | TranscriptEventOf<'reasoning.delta'>

const isDelta = (event: TranscriptEvent): event is Delta => event.kind === 'assistant.delta' || event.kind === 'reasoning.delta'
const isMeta = (event: TranscriptEvent): boolean => event.kind === 'usage' || event.kind === 'commands'

function sameEnvelope(a: TranscriptEvent, b: TranscriptEvent): boolean {
  return a.scope === b.scope && a.carried === b.carried && a.replayed === b.replayed
}

function continues(earlier: TranscriptEvent, later: TranscriptEvent): boolean {
  if (!sameEnvelope(earlier, later)) return false
  if (earlier.kind === 'tool.update') return later.kind === 'tool.update' && earlier.toolCallId === later.toolCallId && later.rawInput !== null
  return isDelta(earlier) && isDelta(later) && earlier.kind === later.kind && earlier.messageId === later.messageId && earlier.parentToolCallId === later.parentToolCallId
}

function foldUpdate(earlier: ToolUpdate, later: ToolUpdate): ToolUpdate {
  const { rawInput: laterInput, output: laterOutput, terminal: laterTerminal, subagent: laterSubagent, ...rest } = later
  const rawInput = laterInput === undefined ? earlier.rawInput : laterInput
  const output = laterOutput ?? earlier.output
  const subagent = earlier.subagent === undefined || laterSubagent === undefined ? (laterSubagent ?? earlier.subagent) : { ...earlier.subagent, ...laterSubagent }
  let terminal = laterTerminal ?? earlier.terminal
  if (earlier.terminal !== undefined && laterTerminal !== undefined) {
    const data = earlier.terminal.data === undefined && laterTerminal.data === undefined ? undefined : `${earlier.terminal.data ?? ''}${laterTerminal.data ?? ''}`
    const exit = laterTerminal.exit ?? earlier.terminal.exit
    terminal = { id: laterTerminal.id, ...(data === undefined ? {} : { data }), ...(exit === undefined ? {} : { exit }) }
  }
  return {
    ...rest,
    content: later.content.length > 0 ? later.content : earlier.content,
    ...(rawInput === undefined ? {} : { rawInput }),
    ...(output === undefined ? {} : { output }),
    ...(terminal === undefined ? {} : { terminal }),
    ...(subagent === undefined ? {} : { subagent }),
  }
}

function fold(earlier: TranscriptEvent, later: TranscriptEvent): TranscriptEvent {
  if (earlier.kind === 'tool.update' && later.kind === 'tool.update') return foldUpdate(earlier, later)
  if (isDelta(earlier) && isDelta(later)) return { ...later, text: `${earlier.text}${later.text}` }
  return later
}

export function compactReplay(events: readonly TranscriptEvent[]): TranscriptEvent[] {
  const lastMeta = new Map<string, number>()
  for (const [index, event] of events.entries()) if (isMeta(event)) lastMeta.set(event.kind, index)
  const started = new Set<string>()
  const out: TranscriptEvent[] = []
  let anchor: TranscriptEvent | null = null
  for (const [index, event] of events.entries()) {
    if (isMeta(event) && lastMeta.get(event.kind) !== index) continue
    const previous = out.at(-1)
    if (previous !== undefined && previous !== anchor && continues(previous, event)) {
      out[out.length - 1] = fold(previous, event)
      continue
    }
    const opensRun: boolean = event.kind === 'tool.update' ? !started.has(event.toolCallId) : isDelta(event) && (previous === undefined || !continues(previous, event))
    anchor = opensRun ? event : null
    if (event.kind === 'tool.start' || event.kind === 'tool.update') started.add(event.toolCallId)
    out.push(event)
  }
  return out
}
