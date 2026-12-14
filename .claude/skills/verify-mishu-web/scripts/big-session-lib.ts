import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const BIG_SESSION_ID = 'b16b16b1-6b16-4b16-8b16-b16b16b16b16'
export const BIG_SESSION_TITLE = 'A very long session'
export const LAST_MESSAGE = 'The last message of the very long session.'
export const MIN_BYTES = 18 * 1024 * 1024

const TOOL_CALLS = 1500
const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore '

const stamp = (seq: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + seq * 1000).toISOString()

function* events(): Generator<unknown, void> {
  let seq = 0
  const next = (body: Record<string, unknown>) => ({ seq: ++seq, ts: stamp(seq), ...body })
  yield next({ kind: 'user', id: 'u1', text: 'Run the long job.', images: [] })
  yield next({ kind: 'status', status: { state: 'running' } })
  for (let tool = 0; tool < TOOL_CALLS; tool++) {
    const toolCallId = `tool-${String(tool)}`
    yield next({ kind: 'tool.start', toolCallId, title: `Run step ${String(tool)}`, toolKind: 'execute', rawInput: { command: `step ${String(tool)}`, notes: FILLER.repeat(40) } })
    for (let chunk = 0; chunk < 8; chunk++) {
      yield next({ kind: 'tool.update', toolCallId, status: 'in_progress', content: [], terminal: { id: toolCallId, data: `${String(chunk)}: ${FILLER.repeat(8)}\n` } })
      if (chunk % 4 === 0) yield next({ kind: 'usage', used: seq, size: 1_000_000 })
    }
    yield next({ kind: 'tool.end', toolCallId, ok: true, output: FILLER.repeat(12), fullOutputLength: FILLER.length * 12, durationMs: 1200 })
    for (const word of ['Step ', `${String(tool)} `, 'is ', 'done.']) yield next({ kind: 'assistant.delta', messageId: `m-${String(tool)}`, text: word })
    yield next({ kind: 'assistant', messageId: `m-${String(tool)}`, text: `Step ${String(tool)} is done.` })
  }
  yield next({ kind: 'assistant', messageId: 'm-last', text: LAST_MESSAGE })
  yield next({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
}

export function writeBigSession(dataDir: string, cwd: string): number {
  const dir = join(dataDir, 'sessions')
  mkdirSync(dir, { recursive: true })
  const lines: string[] = []
  let bytes = 0
  for (const event of events()) {
    const line = `${JSON.stringify(event)}\n`
    bytes += line.length
    lines.push(line)
  }
  writeFileSync(join(dir, `${BIG_SESSION_ID}.events.jsonl`), lines.join(''))
  const session = {
    id: BIG_SESSION_ID,
    agent: 'fake',
    owner: 'verify',
    cwd,
    extraDirs: [],
    appMode: 'default',
    config: {},
    title: BIG_SESSION_TITLE,
    titleLocked: true,
    started: true,
    unsent: [],
    queuePaused: false,
    gone: false,
    finishedAt: stamp(lines.length),
    unseen: false,
    archivedAt: null,
    createdAt: stamp(0),
    updatedAt: stamp(lines.length),
  }
  writeFileSync(join(dir, `${BIG_SESSION_ID}.json`), JSON.stringify(session, null, 2))
  return bytes
}
