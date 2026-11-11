import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { client, methods, ndJsonStream } from '@agentclientprotocol/sdk'
import type { ClientConnection, PermissionOptionKind, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { FAKE_AGENT_ENTRY } from '@mishu/acp-fake-agent'

interface Harness {
  readonly updates: SessionUpdate[]
  readonly connection: ClientConnection
  readonly offered: string[]
  answer: PermissionOptionKind
  prompt(sessionId: string, text: string): Promise<StopReason>
  newSession(): Promise<string>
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
    async newSession() {
      await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
      const created = await harness.connection.agent.request(methods.agent.session.new, { cwd: '/work', mcpServers: [] })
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
})
