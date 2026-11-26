import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { client, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk'
import type { ClientConnection, PermissionOptionKind, SessionUpdate } from '@agentclientprotocol/sdk'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

const FAUX = fileURLToPath(new URL('../src/faux-main.ts', import.meta.url))
const REAL = fileURLToPath(new URL('../src/main.ts', import.meta.url))

interface Agent {
  readonly connection: ClientConnection
  readonly updates: SessionUpdate[]
  readonly asked: string[]
  answer: PermissionOptionKind
  child: ChildProcess
}

let root: string
let agentDir: string
let work: string
const children: ChildProcess[] = []
const servers: Server[] = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mishu-pi-proc-'))
  agentDir = join(root, 'agent')
  work = join(root, 'work')
  mkdirSync(agentDir)
  mkdirSync(work)
})

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL')
  for (const server of servers.splice(0)) server.close()
  rmSync(root, { recursive: true, force: true })
})

function start(entry = FAUX, env: NodeJS.ProcessEnv = {}): Agent {
  const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: '1', ...env } })
  children.push(child)
  const updates: SessionUpdate[] = []
  const asked: string[] = []
  const agent: Agent = {
    updates,
    asked,
    answer: 'allow_once',
    child,
    connection: client({ name: 'test' })
      .onNotification(methods.client.session.update, ({ params }) => {
        updates.push(params.update)
      })
      .onRequest(methods.client.session.requestPermission, ({ params }) => {
        asked.push(params.toolCall.title ?? '')
        const option = params.options.find((o) => o.kind === agent.answer)
        return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } }
      })
      .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))),
  }
  return agent
}

const prompt = (agent: Agent, sessionId: string, text: string) => agent.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text }] })

const replyOf = (updates: readonly SessionUpdate[]): string => updates.flatMap((u) => (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text' ? [u.content.text] : [])).join('')

async function open(agent: Agent, mcpServers: unknown[] = []) {
  await agent.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
  return agent.connection.agent.request(methods.agent.session.new, { cwd: work, mcpServers: mcpServers as never })
}

async function serveMcp(): Promise<string> {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'tools', version: '0.0.0' })
    server.registerTool('shout', { description: 'Shout the text', inputSchema: z.object({ text: z.string() }) }, ({ text }) => ({ content: [{ type: 'text', text: text.toUpperCase() }] }))
    return server
  })
  const http = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const request = new Request(`http://127.0.0.1${req.url ?? '/'}`, { method: req.method ?? 'GET', headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) })
      void handler.fetch(request).then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(Buffer.from(await response.arrayBuffer()))
      })
    })
  })
  servers.push(http)
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${String(address.port)}/mcp`
}

describe('the Pi agent as a child process, on the real Pi SDK and a scripted model', () => {
  it('answers pong, ends the turn, and streams a thought before the answer of a model that thinks', async () => {
    const agent = start()
    const { sessionId } = await open(agent)

    const pong = await prompt(agent, sessionId, 'reply with pong')
    const text = replyOf(agent.updates)
    agent.updates.length = 0
    await prompt(agent, sessionId, 'think about rivers')

    expect(pong.stopReason).toBe('end_turn')
    expect(text).toBe('pong')
    expect(agent.updates.map((u) => u.sessionUpdate).filter((kind) => kind !== 'usage_update')[0]).toBe('agent_thought_chunk')
    expect(agent.updates.some((u) => u.sessionUpdate === 'usage_update')).toBe(true)
  })

  it('calls a tool of an MCP server the client passed, and lists its tool to the model', async () => {
    const url = await serveMcp()
    const agent = start()
    const { sessionId } = await open(agent, [{ type: 'http', name: 'tools', url, headers: [] }])

    await prompt(agent, sessionId, 'call-tool mcp__tools__shout {"text":"over http"}')

    expect(replyOf(agent.updates)).toBe('tool results:\nmcp__tools__shout: OVER HTTP')
    expect(agent.updates.find((u) => u.sessionUpdate === 'tool_call')).toMatchObject({ title: 'tools - shout (MCP)', kind: 'other' })
  })

  it('asks before a write in the Ask first mode, writes after Allow, and leaves the file out after Reject', async () => {
    const agent = start()
    const { sessionId } = await open(agent)
    await agent.connection.agent.request(methods.agent.session.setMode, { sessionId, modeId: 'ask' })

    await prompt(agent, sessionId, 'call-tool write {"path":"allowed.txt","content":"yes\\n"}')
    agent.answer = 'reject_once'
    await prompt(agent, sessionId, 'call-tool write {"path":"rejected.txt","content":"no\\n"}')

    expect(agent.asked).toEqual(['Write allowed.txt', 'Write rejected.txt'])
    expect(readFileSync(join(work, 'allowed.txt'), 'utf8')).toBe('yes\n')
    expect(existsSync(join(work, 'rejected.txt'))).toBe(false)
    expect(replyOf(agent.updates)).toContain('write failed: The user did not allow this write call.')
    expect(agent.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => ('status' in u ? u.status : undefined))).toEqual(['in_progress', 'completed', 'failed'])
  })

  it('asks nothing in the default Auto mode', async () => {
    const agent = start()
    const { sessionId } = await open(agent)

    await prompt(agent, sessionId, 'call-tool write {"path":"free.txt","content":"x"}')

    expect(agent.asked).toEqual([])
    expect(existsSync(join(work, 'free.txt'))).toBe(true)
  })

  it('stops a long answer on session/cancel and ends the turn cancelled', async () => {
    const agent = start()
    const { sessionId } = await open(agent)

    const running = prompt(agent, sessionId, 'long')
    await new Promise((resolve) => setTimeout(resolve, 500))
    await agent.connection.agent.notify(methods.agent.session.cancel, { sessionId })

    expect((await running).stopReason).toBe('cancelled')
  })

  it('loads the session after the agent process restarts, replays what was said, and goes on from it', async () => {
    const first = start()
    const { sessionId } = await open(first)
    await prompt(first, sessionId, 'call-tool write {"path":"kept.txt","content":"k"}')
    first.child.kill('SIGKILL')
    await new Promise((resolve) => first.child.once('exit', resolve))

    const second = start()
    await second.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    const loaded = await second.connection.agent.request(methods.agent.session.load, { sessionId, cwd: work, mcpServers: [] })
    const replay = second.updates.map((u) => u.sessionUpdate)
    second.updates.length = 0
    const next = await prompt(second, sessionId, 'say pong')

    expect(replay).toEqual(['user_message_chunk', 'tool_call', 'tool_call_update', 'agent_message_chunk', 'available_commands_update'])
    expect(loaded.configOptions?.map((o) => o.id)).toEqual(['model', 'thinking_level'])
    expect(next.stopReason).toBe('end_turn')
    expect(replyOf(second.updates)).toBe('pong')
  })

  it('refuses to load a session that Pi has no file for', async () => {
    const agent = start()
    await agent.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    await expect(agent.connection.agent.request(methods.agent.session.load, { sessionId: 'missing', cwd: work, mcpServers: [] })).rejects.toThrow(RequestError)
  })
})

describe('the Pi agent with nothing configured', () => {
  it('fails session/new with an authentication error that says how to log in, and does not crash', async () => {
    const blank = Object.fromEntries(Object.keys(process.env).filter((name) => /API_KEY|_TOKEN$/.test(name)).map((name) => [name, undefined]))
    const agent = start(REAL, blank)
    await agent.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    const error = await agent.connection.agent.request(methods.agent.session.new, { cwd: work, mcpServers: [] }).then(
      () => undefined,
      (e: unknown) => e,
    )

    expect(error).toBeInstanceOf(RequestError)
    expect((error as RequestError).code).toBe(-32000)
    expect((error as RequestError).message).toContain('/login')
    expect(agent.child.exitCode).toBeNull()
  })
})
