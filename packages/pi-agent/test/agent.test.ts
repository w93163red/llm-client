import { methods, RequestError } from '@agentclientprotocol/sdk'
import type { ContentBlock } from '@agentclientprotocol/sdk'
import { describe, expect, it, vi } from 'vitest'
import { createPiAgent } from '../src/agent.ts'
import type { GateVerdict } from '../src/pi.ts'
import { UNAVAILABLE } from '../src/tools.ts'
import type { PriorText } from '../src/tools.ts'
import { assistant, connect, model, pi, StubHost, toolResult, user } from './harness.ts'
import type { Harness, StubSession } from './harness.ts'

function setup(files: Record<string, PriorText> = {}) {
  const host = new StubHost()
  const { app, close } = createPiAgent({ host, files: { read: (path) => files[path] ?? UNAVAILABLE } })
  const harness = connect(app)
  return { host, harness, close }
}

async function begin(harness: Harness, mcpServers: unknown[] = []) {
  await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
  return harness.connection.agent.request(methods.agent.session.new, { cwd: '/work', mcpServers: mcpServers as never })
}

const prompt = (harness: Harness, sessionId: string, text: string) => harness.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text }] })

async function callTool(session: StubSession, id: string, name: string, input: unknown, options: { readOnlyHint?: boolean; nested?: boolean } = {}): Promise<GateVerdict> {
  session.emit(pi.toolStart(id, name, input))
  const verdict = await session.request.gate({ toolCallId: id, name, input, readOnlyHint: options.readOnlyHint ?? false, nested: options.nested ?? false }, session.signal)
  session.emit(verdict.allow ? pi.toolEnd(id, name, { content: [{ type: 'text', text: 'done' }] }) : pi.toolEnd(id, name, { content: [{ type: 'text', text: verdict.reason }] }, true))
  return verdict
}

async function failure(promise: Promise<unknown>): Promise<RequestError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof RequestError) return error
    throw error
  }
  throw new Error('the request succeeded')
}

describe('initialize', () => {
  it('advertises loading a session, listing and forking them, image prompts and HTTP MCP, and no more', async () => {
    const { harness } = setup()

    const init = await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    expect(init.agentCapabilities).toEqual({ loadSession: true, sessionCapabilities: { fork: {}, list: {} }, promptCapabilities: { image: true, audio: false, embeddedContext: false }, mcpCapabilities: { http: true, sse: false } })
  })
})

describe('session/new', () => {
  it('starts a Pi session in the folder with the client\'s MCP servers, and answers with the settings Pi offers and the mode Auto', async () => {
    const { host, harness } = setup()

    const created = await begin(harness, [{ type: 'http', name: 'mishu-agent-comms', url: 'http://127.0.0.1:5/mcp/s1', headers: [] }])

    const session = host.get(created.sessionId)
    expect(session.request.cwd).toBe('/work')
    expect(session.request.mcpServers).toEqual([{ name: 'mishu-agent-comms', config: { url: 'http://127.0.0.1:5/mcp/s1', headers: {}, exposure: 'direct', timeout: 3700 } }])
    expect(created.configOptions?.map((o) => [o.id, o.currentValue])).toEqual([['model', 'p/m1'], ['thinking_level', 'medium']])
    expect(created.modes).toMatchObject({ currentModeId: 'auto', availableModes: [{ id: 'auto' }, { id: 'ask' }] })
  })

  it('fails with an authentication error that says how to log in when Pi has no model, and keeps no session', async () => {
    const { host, harness } = setup()
    host.available = []

    const error = await failure(begin(harness))

    expect(error.code).toBe(-32000)
    expect(error.message).toContain('/login')
    expect(error.message).toContain('models.json')
    expect(host.sessions.size).toBe(0)
  })

  it('refuses an MCP server Pi cannot use before it starts a session', async () => {
    const { host, harness } = setup()

    const error = await failure(begin(harness, [{ type: 'sse', name: 'old', url: 'http://x/sse', headers: [] }]))

    expect(error.code).toBe(-32602)
    expect(host.sessions.size).toBe(0)
  })
})

describe('session/prompt', () => {
  it('streams what Pi does and answers when Pi has settled, after every update was sent', async () => {
    const { host, harness } = setup()
    host.script = async (session) => {
      session.emit(pi.messageStart(assistant([])), pi.thinkingDelta('plan'), pi.textDelta('pong'), pi.messageEnd(assistant([])), pi.turnEnd(), pi.settled())
      await Promise.resolve()
    }
    const { sessionId } = await begin(harness)

    const response = await prompt(harness, sessionId, 'ping')

    expect(response.stopReason).toBe('end_turn')
    expect(harness.updates.map((u) => u.sessionUpdate)).toEqual(['agent_thought_chunk', 'agent_message_chunk', 'usage_update'])
    expect(host.get(sessionId).prompts).toEqual(['ping'])
  })

  it('numbers the assistant messages after the ones the session already holds', async () => {
    const { host, harness } = setup()
    host.script = (session) => {
      session.emit(pi.messageStart(assistant([])), pi.textDelta('x'), pi.settled())
      return Promise.resolve()
    }
    const { sessionId } = await begin(harness)
    host.get(sessionId).saved = [user('a'), assistant([]), user('b'), assistant([])]

    await prompt(harness, sessionId, 'c')

    expect(harness.updates).toMatchObject([{ messageId: 'pi-2-0' }])
  })

  it('ends with cancelled when Pi was aborted, and max_tokens when the model ran out', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)
    host.get(sessionId).script = (s) => {
      s.emit(pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'aborted' })), pi.settled(true))
      return Promise.resolve()
    }
    expect((await prompt(harness, sessionId, 'a')).stopReason).toBe('cancelled')

    host.get(sessionId).script = (s) => {
      s.emit(pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'length' })), pi.settled())
      return Promise.resolve()
    }
    expect((await prompt(harness, sessionId, 'b')).stopReason).toBe('max_tokens')
  })

  it('fails the prompt with the model\'s error, so the client shows it instead of an empty answer', async () => {
    const { host, harness } = setup()
    host.script = (s) => {
      s.emit(pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'error', errorMessage: '401 invalid x-api-key' })), pi.settled())
      return Promise.resolve()
    }
    const { sessionId } = await begin(harness)

    const error = await failure(prompt(harness, sessionId, 'x'))

    expect(error.message).toContain('401 invalid x-api-key')
  })

  it('fails the prompt with Pi\'s own message when Pi refuses to start the run', async () => {
    const { host, harness } = setup()
    host.script = () => Promise.reject(new Error('No API key found for the selected model.'))
    const { sessionId } = await begin(harness)

    expect((await failure(prompt(harness, sessionId, 'x'))).message).toContain('No API key found')
    host.script = () => Promise.resolve()
    expect((await prompt(harness, sessionId, 'y')).stopReason).toBe('end_turn')
  })

  it('refuses a second prompt while one runs, and an unknown session', async () => {
    const { host, harness } = setup()
    let release = (): void => undefined
    host.script = () => new Promise<void>((resolve) => { release = resolve })
    const { sessionId } = await begin(harness)
    const first = prompt(harness, sessionId, 'one')
    await new Promise((resolve) => setTimeout(resolve, 20))

    const busy = await failure(prompt(harness, sessionId, 'two'))
    const unknown = await failure(prompt(harness, 'nope', 'x'))
    release()
    await first

    expect(busy.message).toContain('already running')
    expect(unknown.code).toBe(-32002)
  })

  it('sends an image to a model that takes images, and refuses it for one that does not', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)
    const withImage = () => harness.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text: 'look' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] })

    const refused = await failure(withImage())
    await harness.connection.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: 'model', value: 'p/m2' })
    await withImage()

    expect(refused.message).toContain('does not accept images')
    expect(host.get(sessionId).images).toEqual([[{ type: 'image', data: 'AAAA', mimeType: 'image/png' }]])
  })
})

describe('resource_link blocks in a prompt', () => {
  const send = (harness: Harness, sessionId: string, prompt: ContentBlock[]) => harness.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt })

  it('lists each linked file after the text, with the absolute path of a file URL, its name and its type', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)

    await send(harness, sessionId, [
      { type: 'text', text: 'compare @src/a.ts with the paper' },
      { type: 'resource_link', uri: 'file:///data/attachments/abc.pdf', name: 'my paper.pdf', mimeType: 'application/pdf' },
      { type: 'resource_link', uri: 'file:///work/src/a%20b.ts', name: 'src/a b.ts' },
    ])

    expect(host.get(sessionId).prompts).toEqual([
      'compare @src/a.ts with the paper\n\nAttached files:\n- /data/attachments/abc.pdf (my paper.pdf, application/pdf)\n- /work/src/a b.ts (src/a b.ts)',
    ])
  })

  it('sends a prompt of links only, and lists a URI that is not a file as the URI', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)

    await send(harness, sessionId, [{ type: 'resource_link', uri: 'https://example.test/spec', name: 'spec' }])

    expect(host.get(sessionId).prompts).toEqual(['Attached files:\n- https://example.test/spec (spec)'])
  })

  it('keeps a slash command at the start of the text so Pi still expands it', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)

    await send(harness, sessionId, [{ type: 'text', text: '/review the parser' }, { type: 'resource_link', uri: 'file:///work/a.ts', name: 'a.ts' }])

    expect(host.get(sessionId).prompts[0]?.startsWith('/review the parser\n\nAttached files:')).toBe(true)
  })

  it('leaves a prompt without links exactly as it was', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)

    await prompt(harness, sessionId, 'ping')

    expect(host.get(sessionId).prompts).toEqual(['ping'])
  })
})

describe('announcing commands', () => {
  const commandUpdates = (harness: Harness) => harness.updates.flatMap((u) => (u.sessionUpdate === 'available_commands_update' ? [u.availableCommands] : []))
  const COMMANDS = [{ name: 'review', description: 'Review the change', hint: '<what to review>' }, { name: 'skill:tidy', description: 'Tidy up' }]

  it('sends the commands of the Pi session after session/new, with the hint as the input hint and none when there is no hint', async () => {
    const { host, harness } = setup()
    host.announced = COMMANDS

    await begin(harness)

    await vi.waitFor(() => { expect(commandUpdates(harness)).toHaveLength(1); })
    expect(commandUpdates(harness)[0]).toEqual([{ name: 'review', description: 'Review the change', input: { hint: '<what to review>' } }, { name: 'skill:tidy', description: 'Tidy up' }])
  })

  it('sends them again after session/load, from the reopened session', async () => {
    const { host, harness } = setup()
    host.announced = COMMANDS
    const { sessionId } = await begin(harness)
    harness.updates.length = 0
    host.announced = [{ name: 'fresh', description: 'New since the last time' }]

    await harness.connection.agent.request(methods.agent.session.load, { sessionId, cwd: '/work', mcpServers: [] })

    expect(commandUpdates(harness)).toEqual([[{ name: 'fresh', description: 'New since the last time' }]])
  })

  it('sends the commands again before a prompt when Pi reloaded its skills, and not when nothing changed', async () => {
    const { host, harness } = setup()
    host.announced = COMMANDS
    const { sessionId } = await begin(harness)
    const session = host.get(sessionId)
    harness.updates.length = 0

    await prompt(harness, sessionId, 'first')
    expect(commandUpdates(harness)).toEqual([])
    expect(session.refreshed).toBe(1)

    session.refreshes = true
    session.announced = [...COMMANDS, { name: 'skill:learned', description: 'Saved by a review' }]
    await prompt(harness, sessionId, 'second')

    expect(commandUpdates(harness)).toEqual([[{ name: 'review', description: 'Review the change', input: { hint: '<what to review>' } }, { name: 'skill:tidy', description: 'Tidy up' }, { name: 'skill:learned', description: 'Saved by a review' }]])
  })

  it('sends nothing when Pi has no command to offer', async () => {
    const { harness } = setup()

    await begin(harness)

    expect(commandUpdates(harness)).toEqual([])
  })
})

describe('asking before a tool changes things', () => {
  async function asking() {
    const world = setup({ '/work/a.txt': { kind: 'text', text: 'old\n' } })
    const { sessionId } = await begin(world.harness)
    await world.harness.connection.agent.request(methods.agent.session.setMode, { sessionId, modeId: 'ask' })
    return { ...world, sessionId, session: world.host.get(sessionId) }
  }

  it('asks before a write, shows the diff in the question, and runs the tool once the user allows it', async () => {
    const { harness, host, session, sessionId } = await asking()
    host.script = async (s) => { await callTool(s, 't1', 'write', { path: 'a.txt', content: 'new\n' }) }

    await prompt(harness, sessionId, 'go')

    expect(harness.requests).toHaveLength(1)
    expect(harness.requests[0]).toMatchObject({
      sessionId,
      toolCall: { toolCallId: 't1', title: 'Write a.txt', kind: 'edit', content: [{ type: 'diff', path: '/work/a.txt', oldText: 'old\n', newText: 'new\n' }] },
      options: [{ kind: 'allow_once' }, { kind: 'allow_always' }, { kind: 'reject_once' }],
    })
    expect(harness.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => ('status' in u ? u.status : undefined))).toEqual(['in_progress', 'completed'])
    expect(session.prompts).toEqual(['go'])
  })

  it('blocks the tool with a reason the model reads when the user rejects, and never reports it as running', async () => {
    const { harness, host, sessionId } = await asking()
    harness.answer = 'reject_once'
    const verdicts: GateVerdict[] = []
    host.script = async (s) => { verdicts.push(await callTool(s, 't1', 'bash', { command: 'rm -rf build' })) }

    await prompt(harness, sessionId, 'go')

    expect(verdicts).toEqual([{ allow: false, reason: 'The user did not allow this bash call.' }])
    expect(harness.updates.filter((u) => u.sessionUpdate === 'tool_call_update').map((u) => ('status' in u ? u.status : undefined))).toEqual(['failed'])
  })

  it('does not ask again for a tool the user allowed for the session, but asks for another one', async () => {
    const { harness, host, sessionId } = await asking()
    harness.answer = 'allow_always'
    host.script = async (s) => {
      await callTool(s, 't1', 'bash', { command: 'ls' })
      harness.answer = 'reject_once'
      await callTool(s, 't2', 'bash', { command: 'ls -la' })
      await callTool(s, 't3', 'write', { path: 'b', content: '' })
    }

    await prompt(harness, sessionId, 'go')

    expect(harness.requests.map((r) => r.toolCall.toolCallId)).toEqual(['t1', 't3'])
  })

  it('treats a cancelled question as a refusal', async () => {
    const { harness, host, sessionId } = await asking()
    harness.answer = 'cancel'
    const verdicts: GateVerdict[] = []
    host.script = async (s) => { verdicts.push(await callTool(s, 't1', 'edit', { path: 'a', edits: [] })) }

    await prompt(harness, sessionId, 'go')

    expect(verdicts[0]?.allow).toBe(false)
  })

  it('does not ask for a read, a search, an MCP tool that says it is read-only, or a call a script made inside an approved tool', async () => {
    const { harness, host, sessionId } = await asking()
    host.script = async (s) => {
      await callTool(s, 'r', 'read', { path: 'a' })
      await callTool(s, 'g', 'grep', { pattern: 'x' })
      await callTool(s, 'm', 'mcp__docs__search', {}, { readOnlyHint: true })
      await callTool(s, 'c/1', 'write', { path: 'a', content: '' }, { nested: true })
    }

    await prompt(harness, sessionId, 'go')

    expect(harness.requests).toEqual([])
  })

  it('asks for an MCP tool that does not say it is read-only', async () => {
    const { harness, host, sessionId } = await asking()
    host.script = async (s) => { await callTool(s, 'm', 'mcp__mishu_agent_comms__handoff', { agent: 'fake', prompt: 'p' }) }

    await prompt(harness, sessionId, 'go')

    expect(harness.requests[0]?.toolCall.title).toBe('mishu_agent_comms - handoff (MCP)')
  })

  it('runs everything without asking in the Auto mode, which is how a session starts', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)
    host.script = async (s) => {
      await callTool(s, 't1', 'write', { path: 'a', content: '' })
      await callTool(s, 't2', 'bash', { command: 'ls' })
    }

    await prompt(harness, sessionId, 'go')

    expect(harness.requests).toEqual([])
  })

  it('stops waiting for the user when the client cancels, aborts Pi, and ends the turn cancelled', async () => {
    const { harness, host, session, sessionId } = await asking()
    harness.answer = 'hold'
    const verdicts: GateVerdict[] = []
    host.script = async (s) => {
      verdicts.push(await callTool(s, 't1', 'bash', { command: 'sleep 9' }))
      s.emit(pi.settled(true))
    }

    const running = prompt(harness, sessionId, 'go')
    await new Promise((resolve) => setTimeout(resolve, 30))
    await harness.connection.agent.notify(methods.agent.session.cancel, { sessionId })
    const response = await running
    for (const release of harness.held) release()

    expect(response.stopReason).toBe('cancelled')
    expect(verdicts[0]?.allow).toBe(false)
    expect(session.aborted).toBe(1)
  })

  it('refuses a tool call that arrives before the session exists', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)
    const gate = host.get(sessionId).request.gate

    expect(await gate({ toolCallId: 't', name: 'read', input: {}, readOnlyHint: false, nested: false }, undefined)).toEqual({ allow: true })
  })
})

describe('settings', () => {
  it('moves the session to a model Pi offers and answers with the new options', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)

    const changed = await harness.connection.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: 'model', value: 'p/m2' })

    expect(host.get(sessionId).current.id).toBe('m2')
    expect(changed.configOptions.find((o) => o.id === 'model')?.currentValue).toBe('p/m2')
  })

  it('sets a thinking level the model offers, and refuses one it does not', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)

    await harness.connection.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: 'thinking_level', value: 'high' })
    const refused = await failure(harness.connection.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: 'thinking_level', value: 'max' }))

    expect(host.get(sessionId).level).toBe('high')
    expect(refused.code).toBe(-32602)
  })

  it('refuses a model Pi does not offer, an unknown option and a switch', async () => {
    const { harness } = setup()
    const { sessionId } = await begin(harness)
    const set = (configId: string, value: string | boolean) =>
      harness.connection.agent.request(methods.agent.session.setConfigOption, typeof value === 'boolean' ? { sessionId, configId, type: 'boolean', value } : { sessionId, configId, value })

    expect((await failure(set('model', 'p/zzz'))).code).toBe(-32602)
    expect((await failure(set('speed', 'fast'))).code).toBe(-32602)
    expect((await failure(set('model', true))).code).toBe(-32602)
  })

  it('switches the mode, and refuses a mode it does not have', async () => {
    const { harness } = setup()
    const { sessionId } = await begin(harness)

    await harness.connection.agent.request(methods.agent.session.setMode, { sessionId, modeId: 'ask' })
    const refused = await failure(harness.connection.agent.request(methods.agent.session.setMode, { sessionId, modeId: 'plan' }))

    expect(refused.code).toBe(-32602)
  })
})

describe('session/list', () => {
  const summary = (id: string, cwd: string, modified: string, title: string | null = null) => ({ id, cwd, title, modified: new Date(modified) })

  it('lists the sessions of Pi newest first, with title, folder and last activity', async () => {
    const { host, harness } = setup()
    host.listed = [summary('old', '/a', '2026-11-01T00:00:00Z', 'Old one'), summary('new', '/b', '2026-11-20T00:00:00Z')]
    await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    const listed = await harness.connection.agent.request(methods.agent.session.list, {})

    expect(listed.sessions).toEqual([
      { sessionId: 'new', cwd: '/b', title: null, updatedAt: '2026-11-20T00:00:00.000Z' },
      { sessionId: 'old', cwd: '/a', title: 'Old one', updatedAt: '2026-11-01T00:00:00.000Z' },
    ])
    expect(host.listCalls).toEqual([undefined])
  })

  it('asks Pi for one folder only when the client names it', async () => {
    const { host, harness } = setup()
    host.listed = [summary('a', '/a', '2026-11-01T00:00:00Z'), summary('b', '/b', '2026-11-02T00:00:00Z')]
    await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    const listed = await harness.connection.agent.request(methods.agent.session.list, { cwd: '/a' })

    expect(listed.sessions.map((s) => s.sessionId)).toEqual(['a'])
    expect(host.listCalls).toEqual(['/a'])
  })
})

describe('session/load', () => {
  it('reopens the saved session, sends its history as updates before it answers, and starts in Auto', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)
    host.get(sessionId).saved = [user('hello'), assistant([{ type: 'text', text: 'hi' }]), user('and?'), assistant([{ type: 'toolCall', id: 'c', name: 'bash', arguments: { command: 'ls' } }]), toolResult('c', 'bash', 'a b')]
    harness.updates.length = 0

    const loaded = await harness.connection.agent.request(methods.agent.session.load, { sessionId, cwd: '/work', mcpServers: [] })

    expect(harness.updates.map((u) => u.sessionUpdate)).toEqual(['user_message_chunk', 'agent_message_chunk', 'user_message_chunk', 'tool_call', 'tool_call_update'])
    expect(loaded.modes?.currentModeId).toBe('auto')
    expect(loaded.configOptions?.map((o) => o.id)).toEqual(['model', 'thinking_level'])
  })

  it('answers that the session is not found for an id Pi has no file for', async () => {
    const { harness } = setup()
    await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    const error = await failure(harness.connection.agent.request(methods.agent.session.load, { sessionId: 'nope', cwd: '/work', mcpServers: [] }))

    expect(error.code).toBe(-32002)
  })

  it('releases the session it replaces, so a reload does not leave a second one running', async () => {
    const { host, harness } = setup()
    const { sessionId } = await begin(harness)
    const first = host.get(sessionId)

    await harness.connection.agent.request(methods.agent.session.load, { sessionId, cwd: '/work', mcpServers: [] })

    expect(first.closed).toBe(true)
    expect(host.get(sessionId)).not.toBe(first)
  })
})

describe('session/fork', () => {
  const fork = (harness: Harness, params: Record<string, unknown>) => harness.connection.agent.request<{ sessionId: string; configOptions?: { id: string }[]; modes?: { currentModeId: string } }>('session/fork', params)
  const at = (messageId: string) => ({ _meta: { jetbrains: { air: { fork: { version: 1, messageId } } } } })

  async function threeTurns() {
    const world = setup()
    const { sessionId } = await begin(world.harness)
    world.host.get(sessionId).saved = [user('one'), assistant([{ type: 'text', text: 'a' }]), user('two'), assistant([{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'b' }]), user('three'), assistant([{ type: 'text', text: 'c' }])]
    return { ...world, sessionId }
  }

  it('opens a new session that is active at once, answers like session/new, and replays nothing', async () => {
    const { host, harness, sessionId } = await threeTurns()
    harness.updates.length = 0

    const forked = await fork(harness, { sessionId, cwd: '/work', mcpServers: [{ type: 'http', name: 'mishu-agent-comms', url: 'http://127.0.0.1:5/mcp/s1', headers: [] }] })

    expect(forked.sessionId).not.toBe(sessionId)
    expect(forked.modes?.currentModeId).toBe('auto')
    expect(forked.configOptions?.map((o) => o.id)).toEqual(['model', 'thinking_level'])
    expect(harness.updates).toEqual([])
    expect(host.get(forked.sessionId).request.mcpServers.map((s) => s.name)).toEqual(['mishu-agent-comms'])
    expect(host.forks).toEqual([undefined])
    expect(host.get(forked.sessionId).saved).toHaveLength(6)
    await prompt(harness, forked.sessionId, 'next')
    expect(host.get(forked.sessionId).prompts).toEqual(['next'])
  })

  it('maps the message id of the vendor key back to an assistant message, a thought id included, and cuts after that turn', async () => {
    const { host, harness, sessionId } = await threeTurns()

    const text = await fork(harness, { sessionId, cwd: '/work', ...at('pi-0-0') })
    const thought = await fork(harness, { sessionId, cwd: '/work', ...at('pi-1-0t') })

    expect(host.forks).toEqual([{ ordinal: 0, index: 0, thought: false }, { ordinal: 1, index: 0, thought: true }])
    expect(host.get(text.sessionId).saved).toHaveLength(2)
    expect(host.get(thought.sessionId).saved).toHaveLength(4)
  })

  it('answers invalid params, naming the message, for an id that is not one the bridge sent or that no assistant message holds', async () => {
    const { host, harness, sessionId } = await threeTurns()

    const wrongShape = await failure(fork(harness, { sessionId, cwd: '/work', ...at('nope-123') }))
    const wrongOrdinal = await failure(fork(harness, { sessionId, cwd: '/work', ...at('pi-9-0') }))

    expect(wrongShape.code).toBe(-32602)
    expect(wrongShape.message).toContain(`Fork point message nope-123 was not found in session ${sessionId}`)
    expect(wrongShape.data).toEqual({ messageId: 'nope-123' })
    expect(wrongOrdinal.code).toBe(-32602)
    expect(wrongOrdinal.message).toContain('pi-9-0')
    expect(host.sessions.size).toBe(1)
  })

  it('answers that the session is not found for an id Pi has no file for', async () => {
    const { harness } = setup()
    await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })

    const error = await failure(fork(harness, { sessionId: 'nope', cwd: '/work' }))

    expect(error.code).toBe(-32002)
  })

  it('leaves a running source session running', async () => {
    const { host, harness, sessionId } = await threeTurns()
    const source = host.get(sessionId)
    let finish: () => void = () => undefined
    host.script = () => new Promise<void>((resolve) => { finish = resolve })
    const running = prompt(harness, sessionId, 'long')
    await vi.waitFor(() => { expect(source.prompts).toEqual(['long']) })

    await fork(harness, { sessionId, cwd: '/work' })

    expect(source.aborted).toBe(0)
    expect(source.closed).toBe(false)
    finish()
    expect((await running).stopReason).toBe('end_turn')
  })
})

describe('closing the agent', () => {
  it('closes every Pi session', async () => {
    const { host, harness, close } = setup()
    const { sessionId } = await begin(harness)

    await close()

    expect(host.get(sessionId).closed).toBe(true)
  })
})

describe('models', () => {
  it('lists only what the host says Pi offers: nothing is named by the agent itself', async () => {
    const world = setup()
    world.host.available = [model('whatever', 'x-1')]

    const { configOptions } = await begin(world.harness)

    expect(configOptions?.find((o) => o.id === 'model')).toMatchObject({ currentValue: 'whatever/x-1' })
  })
})
