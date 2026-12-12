import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { Readable, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { client, methods, ndJsonStream } from '@agentclientprotocol/sdk'
import type { ClientCapabilities, ClientConnection, ContentBlock, McpServer as AcpMcpServer, PermissionOptionKind, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { FAKE_AGENT_ENTRY } from '@mishu/acp-fake-agent'
import { z } from 'zod'

interface Harness {
  readonly updates: SessionUpdate[]
  readonly connection: ClientConnection
  readonly offered: string[]
  answer: PermissionOptionKind
  prompt(sessionId: string, text: string): Promise<StopReason>
  newSession(mcpUrl?: string, clientCapabilities?: ClientCapabilities): Promise<string>
}

const children: ChildProcess[] = []
const dirs: string[] = []

async function stateDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mishu-fake-'))
  dirs.push(dir)
  return dir
}

function start(dir?: string, extraEnv: NodeJS.ProcessEnv = {}): Harness {
  const child = spawn(process.execPath, [FAKE_AGENT_ENTRY], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, ...(dir ? { MISHU_FAKE_AGENT_STATE_DIR: dir } : {}), ...extraEnv },
  })
  children.push(child)
  const updates: SessionUpdate[] = []
  const offered: string[] = []
  const harness: Harness = {
    updates,
    offered,
    answer: 'allow_once',
    connection: client({ name: 'test' })
      .onNotification(methods.client.session.update, ({ params }) => {
        updates.push(params.update)
      })
      .onRequest(methods.client.session.requestPermission, ({ params }) => {
        offered.push(...params.options.map((o) => `${o.kind}:${o.optionId}`))
        const option = params.options.find((o) => o.kind === harness.answer)
        return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } }
      })
      .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))),
    async prompt(sessionId, text) {
      const response = await harness.connection.agent.request(methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: 'text', text }],
      })
      return response.stopReason
    },
    async newSession(mcpUrl, clientCapabilities) {
      await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1, ...(clientCapabilities ? { clientCapabilities } : {}) })
      const mcpServers: AcpMcpServer[] = mcpUrl === undefined ? [] : [{ type: 'http', name: 'tools', url: mcpUrl, headers: [] }]
      const created = await harness.connection.agent.request(methods.agent.session.new, { cwd: '/work', mcpServers })
      return created.sessionId
    },
  }
  return harness
}

afterEach(async () => {
  for (const child of children.splice(0)) child.kill()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const textOf = (updates: readonly SessionUpdate[], kind: 'agent_message_chunk' | 'user_message_chunk') =>
  updates.flatMap((u) => (u.sessionUpdate === kind && u.content.type === 'text' ? [u.content.text] : [])).join('')

describe('fake agent', () => {
  it('streams "pong" as agent_message_chunks of one message and ends the turn', async () => {
    const h = start()
    const id = await h.newSession()

    const stop = await h.prompt(id, 'pong')

    const chunks = h.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk')
    expect(chunks.length).toBe(2)
    expect(new Set(chunks.map((c) => c.messageId)).size).toBe(1)
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('pong')
    expect(stop).toBe('end_turn')
  })

  it('offers permission options whose ids differ from their kinds, and completes the tool with a diff on allow', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'please edit notes')

    expect(h.offered).toEqual(['allow_once:opt-yes', 'allow_always:opt-always', 'reject_once:opt-no'])
    const final = h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1)
    expect(final).toMatchObject({
      status: 'completed',
      content: [{ type: 'diff', path: 'notes.txt', oldText: 'hello', newText: 'hello world' }],
    })
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('Edited notes.txt')
  })

  it('fails the tool on reject', async () => {
    const h = start()
    h.answer = 'reject_once'
    const id = await h.newSession()

    const stop = await h.prompt(id, 'edit it')

    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => u.status)).toEqual(['failed'])
    expect(stop).toBe('end_turn')
  })

  it('streams a display terminal inside a tool call when the client advertised _meta.terminal_output', async () => {
    const h = start()
    const id = await h.newSession(undefined, { _meta: { terminal_output: true } })

    await h.prompt(id, 'termout')

    const tools = h.updates.filter((u) => u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update')
    const call = tools[0]
    expect(call).toMatchObject({ sessionUpdate: 'tool_call', kind: 'execute', _meta: { terminal_info: { terminal_id: call?.toolCallId } } })
    expect(tools.flatMap((u) => (u._meta?.['terminal_output'] as { data: string } | undefined)?.data ?? [])).toEqual([
      '\u001b[32mTERMINAL-MARKER\u001b[0m first\r\n',
      '\u001b[31mred line\u001b[0m\r\n',
    ])
    expect(tools.at(-1)).toMatchObject({ status: 'completed', _meta: { terminal_exit: { exit_code: 0, signal: null } } })
  })

  it('falls back to plain tool output when the client did not advertise _meta.terminal_output', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'termout')

    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1)).toMatchObject({ status: 'completed', rawOutput: 'TERMINAL-MARKER plain' })
    expect(h.updates.some((u) => u._meta?.['terminal_info'] !== undefined)).toBe(false)
  })

  it('runs a run-shell prompt in /bin/sh with its own environment, like an agent tool', async () => {
    const h = start(undefined, { MISHU_FAKE_TOOL_VAR: 'seen-by-the-tool' })
    const id = await h.newSession()

    await h.prompt(id, 'run-shell printf "%s" "$MISHU_FAKE_TOOL_VAR"')

    expect(h.updates.find((u) => u.sessionUpdate === 'tool_call')).toMatchObject({ kind: 'execute', rawInput: { command: 'printf "%s" "$MISHU_FAKE_TOOL_VAR"' } })
    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1)).toMatchObject({ status: 'completed', rawOutput: 'seen-by-the-tool' })
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('shell exit 0: seen-by-the-tool')
  })

  it('reports a failing run-shell command as a failed tool with its exit code', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'run-shell echo partial; exit 3')

    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1)).toMatchObject({ status: 'failed', rawOutput: 'partial' })
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('shell exit 3: partial')
  })

  it('starts a background shell as an execute tool call with run_in_background set', async () => {
    const h = start()
    const id = await h.newSession()

    const stop = await h.prompt(id, 'run it in the background')

    expect(stop).toBe('end_turn')
    expect(h.updates.find((u) => u.sessionUpdate === 'tool_call')).toMatchObject({
      kind: 'execute',
      title: 'npm run watch',
      rawInput: { command: 'npm run watch', run_in_background: true },
    })
    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => u.status)).toEqual(['completed'])
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('Started a background shell')
  })

  it('runs a work turn with thinking, short text between tool calls, a failing tool and a permission, then the answer', async () => {
    const h = start()
    const id = await h.newSession()

    const stop = await h.prompt(id, 'run-work fail ask')

    expect(stop).toBe('end_turn')
    expect(h.updates[0]?.sessionUpdate).toBe('agent_thought_chunk')
    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call').map((u) => u.kind)).toEqual(['read', 'execute', 'execute', 'edit'])
    expect(h.updates.some((u) => u.sessionUpdate === 'tool_call_update' && u.status === 'failed')).toBe(true)
    expect(h.offered.length).toBeGreaterThan(0)
    expect(textOf(h.updates, 'agent_message_chunk')).toContain('All done.')
  })

  it('retries a failing tool once when the work turn says retry, so the last call completes', async () => {
    const h = start()
    const id = await h.newSession()

    expect(await h.prompt(id, 'run-work retry')).toBe('end_turn')

    const statuses = h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => u.status)
    expect(statuses.slice(-2)).toEqual(['failed', 'completed'])
  })

  it('runs two parallel subagents whose steps name their Task tool call as the parent', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'run-subagents')

    const tasks = h.updates.filter((u) => u.sessionUpdate === 'tool_call' && u.title === 'Task').map((u) => (u.sessionUpdate === 'tool_call' ? u.toolCallId : ''))
    expect(tasks).toHaveLength(2)
    const parentOf = (u: SessionUpdate): unknown => (u._meta?.['claudeCode'] as { parentToolUseId?: string } | undefined)?.parentToolUseId
    const stamped = h.updates.filter((u) => parentOf(u) !== undefined)
    expect(new Set(stamped.map(parentOf))).toEqual(new Set(tasks))
    expect(stamped.map((u) => u.sessionUpdate)).toEqual(expect.arrayContaining(['agent_thought_chunk', 'tool_call', 'tool_call_update', 'agent_message_chunk']))
    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update' && u.status === 'completed' && tasks.includes(u.toolCallId)).length).toBe(2)
    expect(h.updates.some((u) => u.sessionUpdate === 'tool_call_update' && typeof u.rawInput === 'object' && u.rawInput !== null && 'subagent_type' in u.rawInput)).toBe(true)
    expect(textOf(h.updates, 'agent_message_chunk')).toContain('Both subagents finished.')
  })

  it('runs a plan with updates and two parallel subagents, one launched in the background', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'run-agent-work')

    const plans = h.updates.flatMap((u) => (u.sessionUpdate === 'plan' ? [u.entries.map((e) => e.status)] : []))
    expect(plans.at(0)).toEqual(['pending', 'pending', 'pending'])
    expect(plans.at(-1)).toEqual(['completed', 'completed', 'completed'])
    expect(plans).toHaveLength(4)
    const tasks = h.updates.flatMap((u) => (u.sessionUpdate === 'tool_call' && u.title === 'Task' ? [u.toolCallId] : []))
    expect(tasks).toHaveLength(2)
    const responses = h.updates.flatMap((u) => {
      const claude = u._meta?.['claudeCode'] as { toolResponse?: { isAsync?: boolean } } | undefined
      return claude?.toolResponse === undefined ? [] : [claude.toolResponse.isAsync === true ? 'async' : 'sync']
    })
    expect(responses.sort()).toEqual(['async', 'sync'])
    const handback = h.updates.find((u) => u.sessionUpdate === 'tool_call' && u.title === 'SubagentHandback')
    expect((handback?._meta?.['claudeCode'] as { parentToolUseId?: string } | undefined)?.parentToolUseId).toBe(tasks[1])
  })

  it('fails one step inside each subagent with "fail", after two reads of its own, and none otherwise', async () => {
    const failedSteps = async (prompt: string) => {
      const h = start()
      await h.prompt(await h.newSession(), prompt)
      const stamped = new Set(h.updates.flatMap((u) => ((u._meta?.['claudeCode'] as { parentToolUseId?: string } | undefined)?.parentToolUseId === undefined || u.sessionUpdate !== 'tool_call_update' || u.status !== 'failed' ? [] : [u.toolCallId])))
      return stamped.size
    }
    expect(await failedSteps('run-agent-work fail')).toBe(2)
    expect(await failedSteps('run-agent-work')).toBe(0)
    const h = start()
    await h.prompt(await h.newSession(), 'run-agent-work fail')
    const reads = h.updates.flatMap((u) => (u.sessionUpdate === 'tool_call' && u.title.startsWith('Read ') && u._meta === undefined ? [u.title] : []))
    expect(reads).toEqual(['Read plan.md', 'Read notes.md'])
  })

  it('sends the background subagent report after the turn ended with "late", the other shapes with "todowrite" and "codex"', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'run-agent-work late')
    const before = h.updates.length
    await vi.waitFor(() => { expect(textOf(h.updates, 'agent_message_chunk')).toContain('The background subagent reported') })
    expect(h.updates.length).toBeGreaterThan(before)

    const todo = start()
    await todo.prompt(await todo.newSession(), 'run-agent-work todowrite')
    expect(todo.updates.some((u) => u.sessionUpdate === 'plan')).toBe(false)
    expect(todo.updates.filter((u) => u.sessionUpdate === 'tool_call' && u.title === 'todowrite')).toHaveLength(4)

    const codex = start()
    await codex.prompt(await codex.newSession(), 'run-agent-work codex')
    expect(codex.updates.flatMap((u) => (u.sessionUpdate === 'tool_call' ? [u.title] : []))).toEqual(expect.arrayContaining(['Start subagent read_config', 'Start subagent watch_build', 'wait', 'Complete subagent read_config', 'Complete subagent watch_build']))
  })

  it('stops a slow prompt with "cancelled" when session/cancel arrives', async () => {
    const h = start()
    const id = await h.newSession()

    const started = Date.now()
    const pending = h.prompt(id, 'slow please')
    await new Promise((resolve) => setTimeout(resolve, 500))
    await h.connection.agent.notify(methods.agent.session.cancel, { sessionId: id })
    const stop = await pending

    expect(stop).toBe('cancelled')
    expect(Date.now() - started).toBeLessThan(1500)
    expect(textOf(h.updates, 'agent_message_chunk')).toMatch(/^part 1 (part 2 )?$/)
  })

  it('runs a slow prompt to the end in about two seconds when nobody cancels', async () => {
    const h = start()
    const id = await h.newSession()
    const started = Date.now()

    const stop = await h.prompt(id, 'slow')

    expect(stop).toBe('end_turn')
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900)
    expect(h.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk').length).toBe(10)
  })

  it('announces steering and takes a message mid-turn without ending the turn, and answers promptRequired when idle', async () => {
    const h = start()
    const id = await h.newSession()
    const initialized = await h.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    expect(initialized._meta).toMatchObject({ steering: { supported: true } })

    const idle = await h.connection.agent.request('_session/steering', { sessionId: id, prompt: [{ type: 'text', text: 'too early' }] })
    expect(idle).toMatchObject({ outcome: 'promptRequired' })

    const pending = h.prompt(id, 'slow')
    await new Promise((resolve) => setTimeout(resolve, 300))
    const steered = await h.connection.agent.request('_session/steering', { sessionId: id, prompt: [{ type: 'text', text: 'look here' }] })
    expect(steered).toMatchObject({ outcome: 'injected' })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(textOf(h.updates, 'agent_message_chunk')).toContain('steered: look here')
    expect(await pending).toBe('end_turn')
    const messages = new Set(h.updates.flatMap((u) => (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text' && u.content.text.startsWith('part') ? [u.messageId] : [])))
    expect(messages.size).toBe(2)
  })

  it('does not announce steering, and answers method not found, when it is turned off', async () => {
    const h = start(undefined, { MISHU_FAKE_NO_STEERING: '1' })
    const id = await h.newSession()
    const initialized = await h.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    expect(initialized._meta).toBeUndefined()
    await expect(h.connection.agent.request('_session/steering', { sessionId: id, prompt: [{ type: 'text', text: 'x' }] })).rejects.toMatchObject({ code: -32601 })
  })

  it('takes the pause between slow chunks from MISHU_FAKE_AGENT_SLOW_CHUNK_MS', async () => {
    const h = start(undefined, { MISHU_FAKE_AGENT_SLOW_CHUNK_MS: '300' })
    const id = await h.newSession()
    const started = Date.now()

    await h.prompt(id, 'slow')

    expect(Date.now() - started).toBeGreaterThanOrEqual(2900)
  })

  it('streams the body of a stream-chunks prompt in chunks of the asked size, as one message', async () => {
    const h = start()
    const id = await h.newSession()

    const stop = await h.prompt(id, 'stream-chunks 4 1 message\nabcdefghij')

    expect(stop).toBe('end_turn')
    const chunks = h.updates.flatMap((u) => (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text' ? [{ id: u.messageId, text: u.content.text }] : []))
    expect(chunks.map((chunk) => chunk.text)).toEqual(['abcd', 'efgh', 'ij'])
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(1)
  })

  it('streams the same body as thinking and as a plan before the message when asked for all three', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'stream-chunks 5 1 thought,plan,message\nstep one\nstep two')

    expect(h.updates.map((u) => u.sessionUpdate).filter((kind) => kind !== 'usage_update')).toEqual([
      ...Array<string>(4).fill('agent_thought_chunk'),
      'plan',
      ...Array<string>(4).fill('agent_message_chunk'),
    ])
    const plan = h.updates.find((u) => u.sessionUpdate === 'plan')
    expect(plan?.entries.map((entry) => entry.content)).toEqual(['step one', 'step two'])
  })

  it('stops a stream-chunks prompt when session/cancel arrives', async () => {
    const h = start()
    const id = await h.newSession()

    const pending = h.prompt(id, 'stream-chunks 1 200 message\nabcdefghijklmnopqrstuvwxyz')
    await new Promise((resolve) => setTimeout(resolve, 500))
    await h.connection.agent.notify(methods.agent.session.cancel, { sessionId: id })

    expect(await pending).toBe('cancelled')
    expect(textOf(h.updates, 'agent_message_chunk').length).toBeLessThan(5)
  })

  it('replays history with the original message ids when a new process loads the session', async () => {
    const dir = await stateDir()
    const first = start(dir)
    const id = await first.newSession()
    await first.prompt(id, 'pong')
    const original = first.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk').map((u) => u.messageId)

    const second = start(dir)
    await second.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    await second.connection.agent.request(methods.agent.session.load, { sessionId: id, cwd: '/work', mcpServers: [] })

    expect(textOf(second.updates, 'user_message_chunk')).toBe('pong')
    expect(textOf(second.updates, 'agent_message_chunk')).toBe('pong')
    expect(second.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk').map((u) => u.messageId)).toEqual(original)
  })

  it('keeps a model chosen with set_config_option until the session is loaded again', async () => {
    const dir = await stateDir()
    const first = start(dir)
    const id = await first.newSession()
    await first.connection.agent.request(methods.agent.session.setConfigOption, { sessionId: id, configId: 'model', value: 'fake-smart' })
    await first.prompt(id, 'which model')

    const second = start(dir)
    await second.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    await second.connection.agent.request(methods.agent.session.load, { sessionId: id, cwd: '/work', mcpServers: [] })
    second.updates.length = 0
    await second.prompt(id, 'which model')

    expect(textOf(first.updates, 'agent_message_chunk')).toBe('model: fake-smart')
    expect(textOf(second.updates, 'agent_message_chunk')).toBe('model: fake-fast')
  })

  it('runs "tools 3" as three completed execute tool calls', async () => {
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, 'tools 3')

    expect(h.updates.flatMap((u) => (u.sessionUpdate === 'tool_call' ? [[u.title, u.kind]] : []))).toEqual([
      ['Run step 1', 'execute'],
      ['Run step 2', 'execute'],
      ['Run step 3', 'execute'],
    ])
    expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => u.status)).toEqual(['completed', 'completed', 'completed'])
  })

  it('writes the file named after "writeskill" and reports it as an edit with that path', async () => {
    const dir = await stateDir()
    const target = join(dir, 'lib', 'demo', 'SKILL.md')
    const h = start()
    const id = await h.newSession()

    await h.prompt(id, `writeskill ${target}`)

    expect(await readFile(target, 'utf8')).toBe('---\nname: written-by-fake\n---\nbody\n')
    expect(h.updates.find((u) => u.sessionUpdate === 'tool_call')).toMatchObject({ kind: 'edit', rawInput: { file_path: target } })
  })

  it('forks a session into a new id when started with fork support and rejects the method otherwise', async () => {
    const withFork = start(undefined, { MISHU_FAKE_FORK: '1' })
    const source = await withFork.newSession()
    const forked = await withFork.connection.agent.request<{ sessionId: string }>('session/fork', { sessionId: source, cwd: '/work' })
    expect(forked.sessionId).not.toBe(source)
    expect(forked.sessionId.startsWith('fake-')).toBe(true)
    expect(await withFork.prompt(forked.sessionId, 'pong')).toBe('end_turn')

    const without = start()
    const id = await without.newSession()
    await expect(without.connection.agent.request('session/fork', { sessionId: id, cwd: '/work' })).rejects.toThrow('Method not found')
  })

  describe('as an MCP client', () => {
    let tools: Server | undefined

    afterEach(() => {
      tools?.closeAllConnections()
      tools?.close()
      tools = undefined
    })

    async function serveTools(): Promise<string> {
      const handler = createMcpHandler(() => {
        const server = new McpServer({ name: 'tools', version: '0.0.0' })
        server.registerTool('shout', { inputSchema: z.object({ text: z.string() }) }, ({ text }) => ({
          content: [{ type: 'text', text: text.toUpperCase() }],
        }))
        server.registerTool('refuse', { inputSchema: z.object({}) }, () => ({ isError: true, content: [{ type: 'text', text: 'not allowed' }] }))
        return server
      })
      tools = createServer((req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
          const body = Buffer.concat(chunks)
          const request = new Request(`http://127.0.0.1${req.url ?? '/'}`, {
            method: req.method ?? 'GET',
            headers: req.headers as Record<string, string>,
            ...(req.method === 'POST' ? { body } : {}),
          })
          void handler.fetch(request).then(async (response) => {
            res.writeHead(response.status, Object.fromEntries(response.headers))
            res.end(Buffer.from(await response.arrayBuffer()))
          })
        })
      })
      await new Promise<void>((resolve) => tools?.listen(0, '127.0.0.1', resolve))
      const address = tools.address()
      if (address === null || typeof address === 'string') throw new Error('no port')
      return `http://127.0.0.1:${String(address.port)}/mcp`
    }

    it('calls the named tool with the given arguments and reports the result', async () => {
      const h = start()
      const id = await h.newSession(await serveTools())

      const stop = await h.prompt(id, "call shout {text:'quiet'}")

      expect(stop).toBe('end_turn')
      expect(textOf(h.updates, 'agent_message_chunk')).toBe('tool shout returned: QUIET')
      expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call').map((u) => u.title)).toEqual(['mcp shout'])
      expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1)).toMatchObject({ status: 'completed', rawOutput: 'QUIET' })
    })

    it('reports a tool-level error as a failed tool call', async () => {
      const h = start()
      const id = await h.newSession(await serveTools())

      await h.prompt(id, 'call refuse {}')

      expect(textOf(h.updates, 'agent_message_chunk')).toBe('tool refuse failed: not allowed')
      expect(h.updates.filter((u) => u.sessionUpdate === 'tool_call_update').at(-1)).toMatchObject({ status: 'failed' })
    })

    it('says so when the session has no injected MCP server', async () => {
      const h = start()
      const id = await h.newSession()

      await h.prompt(id, "call shout {text:'x'}")

      expect(textOf(h.updates, 'agent_message_chunk')).toBe('no MCP server was injected, cannot call shout')
    })
  })
})

describe('fake agent images', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const block = { type: 'image' as const, mimeType: 'image/png', data: png.toString('base64') }
  const send = (h: Harness, sessionId: string, text: string) =>
    h.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text }, block] })

  it('advertises the image prompt capability, unless told not to', async () => {
    for (const [env, image] of [[{}, true], [{ MISHU_FAKE_NO_IMAGES: '1' }, false]] as const) {
      const h = start(undefined, env)
      const init = await h.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
      expect(init.agentCapabilities?.promptCapabilities?.image).toBe(image)
    }
  })

  it('says the mime type, byte count and sha256 of each image it received', async () => {
    const h = start()
    const id = await h.newSession()
    await send(h, id, 'what is this')
    const sha = createHash('sha256').update(png).digest('hex')
    expect(textOf(h.updates, 'agent_message_chunk')).toBe(`saw 1 image: image/png 16 bytes sha256 ${sha}`)
  })

  it('rejects a prompt with an image when the text asks for it or the agent is set to', async () => {
    const asked = start()
    await expect(send(asked, await asked.newSession(), 'rejectimages')).rejects.toThrow('The current model does not support image input')
    const set = start(undefined, { MISHU_FAKE_REJECT_IMAGES: '1' })
    await expect(send(set, await set.newSession(), 'hello')).rejects.toThrow('The current model does not support image input')
  })

  it('replays a sent image as an image block, and in the codex profile as a text link with the data URL', async () => {
    for (const [env, expected] of [[{}, 'image'], [{ MISHU_FAKE_PROFILE: 'codex' }, 'text']] as const) {
      const dir = await stateDir()
      const first = start(dir, env)
      const id = await first.newSession()
      await send(first, id, 'look')
      const second = start(dir, env)
      await second.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
      await second.connection.agent.request(methods.agent.session.load, { sessionId: id, cwd: '/work', mcpServers: [] })
      const users = second.updates.flatMap((u) => (u.sessionUpdate === 'user_message_chunk' ? [u.content] : []))
      expect(users.map((c) => c.type)).toEqual(['text', expected])
      expect(users[1]).toMatchObject(expected === 'image' ? block : { text: `[@image](data:image/png;base64,${block.data})` })
    }
  })
})

describe('fake agent commands', () => {
  const commandUpdates = (h: Harness) => h.updates.flatMap((u) => (u.sessionUpdate === 'available_commands_update' ? [u.availableCommands] : []))

  it('announces nothing unless asked to, so no existing transcript changes', async () => {
    const h = start()
    const id = await h.newSession()
    await h.prompt(id, 'refresh commands')
    expect(commandUpdates(h)).toEqual([])
  })

  it('announces three commands after session/new, one with an input hint, and again after session/load', async () => {
    const dir = await stateDir()
    const first = start(dir, { MISHU_FAKE_COMMANDS: '1' })
    const id = await first.newSession()
    await vi.waitFor(() => { expect(commandUpdates(first)).toHaveLength(1); })
    expect(commandUpdates(first)[0]?.map((c) => c.name)).toEqual(['review', 'init', 'compact'])
    expect(commandUpdates(first)[0]?.[0]?.input).toEqual({ hint: 'what to review' })
    expect(commandUpdates(first)[0]?.[1]?.input).toBeUndefined()

    const second = start(dir, { MISHU_FAKE_COMMANDS: '1' })
    await second.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    await second.connection.agent.request(methods.agent.session.load, { sessionId: id, cwd: '/work', mcpServers: [] })
    await vi.waitFor(() => { expect(commandUpdates(second)).toHaveLength(1); })
    expect(commandUpdates(second)[0]?.map((c) => c.name)).toEqual(['review', 'init', 'compact'])
  })

  it('sends a different list when the prompt says refresh commands, and keeps it after a load', async () => {
    const dir = await stateDir()
    const first = start(dir, { MISHU_FAKE_COMMANDS: '1' })
    const id = await first.newSession()
    await first.prompt(id, 'please refresh commands')
    await vi.waitFor(() => { expect(commandUpdates(first)).toHaveLength(2); })
    expect(commandUpdates(first)[1]?.map((c) => c.name)).toEqual(['ship', 'status'])

    const second = start(dir, { MISHU_FAKE_COMMANDS: '1' })
    await second.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
    await second.connection.agent.request(methods.agent.session.load, { sessionId: id, cwd: '/work', mcpServers: [] })
    await vi.waitFor(() => { expect(commandUpdates(second)).toHaveLength(1); })
    expect(commandUpdates(second)[0]?.map((c) => c.name)).toEqual(['ship', 'status'])
  })
})

describe('fake agent refreshing commands in capitals', () => {
  it('takes Refresh Commands the same as refresh commands', async () => {
    const h = start(await stateDir(), { MISHU_FAKE_COMMANDS: '1' })
    const id = await h.newSession()
    await h.prompt(id, 'Refresh Commands')
    await vi.waitFor(() => { expect(h.updates.filter((u) => u.sessionUpdate === 'available_commands_update')).toHaveLength(2); })
  })
})

describe('fake agent resource links', () => {
  let folder = ''
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'mishu-fake-links-'))
    dirs.push(folder)
    await writeFile(join(folder, 'notes.md'), '# the title line\nsecond line\n')
    await writeFile(join(folder, 'paper.pdf'), Buffer.from('%PDF-1.4\n%\xe2\xe3\n', 'latin1'))
  })
  const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
  const link = (name: string, uri: string, mimeType?: string) => ({ type: 'resource_link' as const, name, uri, ...(mimeType ? { mimeType } : {}) })
  const send = (h: Harness, sessionId: string, prompt: ContentBlock[]) => h.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt })

  it('reads each file link, says its size and sha256, and the first line of a text file', async () => {
    const h = start()
    const id = await h.newSession()
    await send(h, id, [{ type: 'text', text: 'what is in them' }, link('notes.md', pathToFileURL(join(folder, 'notes.md')).href), link('paper.pdf', pathToFileURL(join(folder, 'paper.pdf')).href, 'application/pdf')])
    const notes = await readFile(join(folder, 'notes.md'))
    const pdf = await readFile(join(folder, 'paper.pdf'))
    expect(textOf(h.updates, 'agent_message_chunk')).toBe(
      [`link notes.md ${String(notes.length)} bytes sha256 ${sha(notes)}`, 'first line: # the title line', `link paper.pdf ${String(pdf.length)} bytes sha256 ${sha(pdf)}`].join('\n'),
    )
  })

  it('gives no first line for a file with a NUL byte that is not a PDF', async () => {
    await writeFile(join(folder, 'data.bin'), Buffer.from([0x68, 0x69, 0x00, 0x0a, 0x68, 0x6f]))
    const h = start()
    const id = await h.newSession()
    await send(h, id, [link('data.bin', pathToFileURL(join(folder, 'data.bin')).href)])
    expect(textOf(h.updates, 'agent_message_chunk')).toMatch(/^link data\.bin 6 bytes sha256 [0-9a-f]{64}$/)
  })

  it('names a link it cannot use', async () => {
    const h = start()
    const id = await h.newSession()
    await send(h, id, [link('web', 'https://example.test/x'), link('gone.txt', pathToFileURL(join(folder, 'gone.txt')).href)])
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('link web unsupported uri\nlink gone.txt unreadable')
  })

  it('answers the text directive when there is one, and the link lines when there is none', async () => {
    const h = start()
    const id = await h.newSession()
    const notes = link('notes.md', pathToFileURL(join(folder, 'notes.md')).href)
    await send(h, id, [{ type: 'text', text: 'pong' }, notes])
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('pong')
    await send(h, id, [{ type: 'text', text: 'summarize @notes.md' }, notes])
    expect(textOf(h.updates, 'agent_message_chunk')).toContain('first line: # the title line')
    expect(textOf(h.updates, 'agent_message_chunk')).not.toContain('echo:')
  })

  it('keeps echoing the text when there is no link', async () => {
    const h = start()
    const id = await h.newSession()
    await h.prompt(id, 'hello there')
    expect(textOf(h.updates, 'agent_message_chunk')).toBe('echo: hello there')
  })

  it('says the images and the links of one prompt', async () => {
    const h = start()
    const id = await h.newSession()
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    await send(h, id, [{ type: 'text', text: 'both' }, { type: 'image', mimeType: 'image/png', data: png.toString('base64') }, link('notes.md', pathToFileURL(join(folder, 'notes.md')).href)])
    const said = textOf(h.updates, 'agent_message_chunk')
    expect(said).toContain('saw 1 image: image/png 16 bytes')
    expect(said).toContain('first line: # the title line')
  })
})
