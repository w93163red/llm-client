import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { PluginHost } from '@mishu/plugin-host'
import type { TranscriptEvent } from '@mishu/protocol'
import { acpRuntime, AgentsService, SessionsService } from '../src/index.ts'

export async function tempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export async function waitFor(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export const kinds = (events: readonly TranscriptEvent[]): string[] => events.map((e) => e.kind)

export async function boot(dataDir: string, env: NodeJS.ProcessEnv = {}) {
  const host = new PluginHost({
    builtins: { 'acp-runtime': acpRuntime({ dataDir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', ...env } }) },
  })
  await host.boot()
  const sessions = host.service(SessionsService)
  const agents = host.service(AgentsService)
  if (!sessions || !agents) throw new Error(`acp-runtime did not start: ${JSON.stringify(host.statuses())}`)
  return { host, sessions, agents }
}

export function distinctPng(seed = 0): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff
    for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(body))
    return Buffer.concat([head, body, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const pixel = Buffer.from([0, seed & 0xff, (seed >> 8) & 0xff, 0x40])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixel)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export function distinctPdf(seed = 0): Buffer {
  return Buffer.from(`%PDF-1.4\n% mishu test document ${String(seed)}\n%%EOF\n`, 'latin1')
}

export interface ExternalTurn {
  readonly user: string
  readonly assistant: string
  readonly tool?: string
}

export interface ExternalSession {
  readonly id: string
  readonly cwd: string
  readonly turns: readonly ExternalTurn[]
  readonly title?: string
  readonly updatedAt?: string
  readonly unloadable?: string
}

// Writes a session the way the fake agent keeps its own: as if the user had started it in the agent's own app.
export async function seedExternalSession(dataDir: string, session: ExternalSession): Promise<string> {
  const stateDir = join(dataDir, 'fake-agent')
  await mkdir(stateDir, { recursive: true })
  const updates = session.turns.flatMap(({ user, assistant, tool }, turn) => [
    { sessionUpdate: 'user_message_chunk', messageId: `${session.id}-u${String(turn)}`, content: { type: 'text', text: user } },
    ...(tool === undefined
      ? []
      : [
          { sessionUpdate: 'tool_call', toolCallId: `${session.id}-t${String(turn)}`, title: tool, kind: 'execute', status: 'in_progress', rawInput: { command: tool } },
          { sessionUpdate: 'tool_call_update', toolCallId: `${session.id}-t${String(turn)}`, status: 'completed', rawOutput: 'done' },
        ]),
    { sessionUpdate: 'agent_message_chunk', messageId: `${session.id}-a${String(turn)}`, content: { type: 'text', text: assistant } },
  ])
  const path = join(stateDir, `${session.id}.json`)
  await writeFile(path, JSON.stringify({ cwd: session.cwd, model: 'fake-fast', mode: 'default', updates, ...(session.title === undefined ? {} : { title: session.title }), ...(session.updatedAt === undefined ? {} : { updatedAt: session.updatedAt }), ...(session.unloadable === undefined ? {} : { unloadable: session.unloadable }) }))
  return path
}
