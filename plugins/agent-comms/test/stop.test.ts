import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionId } from '@mishu/protocol'
import { AgentCommsService } from '../src/index.ts'
import { Comms } from '../src/comms.ts'
import { boot, childrenOf, newRoot, removeDir, tempDir, userTexts, waitFor } from './helpers.ts'
import type { Runtime } from './helpers.ts'

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.comms.dispose()
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
})

async function start(): Promise<Runtime> {
  const runtime = await boot(dir)
  running.push(runtime)
  return runtime
}

const hasDelta = (runtime: Runtime, id: string): boolean => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta')
const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function assignedWhileRunning(runtime: Runtime, parent: string): Promise<string> {
  const started = await runtime.comms.askAgent(parent, { agent: 'fake', prompt: 'slow' })
  if (!started.ok) throw new Error(started.text)
  return started.value.id
}

describe('Stop on a session that started children', () => {
  it('stops the children started in that turn and does not wake the parent with their results', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')
    const childId = await assignedWhileRunning(runtime, root.id)
    await waitFor(() => hasDelta(runtime, childId), 'the child to stream')

    await runtime.sessions.cancel(root.id)
    await turn.done

    await waitFor(() => runtime.sessions.get(childId)?.status === 'idle', 'the child to stop')
    expect(runtime.sessions.events(childId).findLast((e) => e.kind === 'status')).toMatchObject({ status: { state: 'idle', stopReason: 'cancelled' } })
    await settle(300)
    expect(runtime.comms.messages().filter((m) => m.kind === 'result')).toEqual([])
    expect(userTexts(runtime.sessions, root.id)).toEqual(['slow'])
    expect(runtime.sessions.get(root.id)?.status).toBe('idle')
  })

  it('stops a child that was still being created when Stop arrived', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')

    const asked = runtime.comms.askAgent(root.id, { agent: 'fake', prompt: 'slow' })
    await runtime.sessions.cancel(root.id)
    await turn.done
    await asked
    await settle(700)

    const children = childrenOf(runtime.sessions, root.id)
    expect(children.map((child) => child.status)).not.toContain('running')
    expect(children.flatMap((child) => userTexts(runtime.sessions, child.id))).toEqual([])
    expect(runtime.comms.messages().filter((m) => m.kind === 'result')).toEqual([])
    expect(userTexts(runtime.sessions, root.id)).toEqual(['slow'])
  })

  it('stops a child whose first prompt was still being sent when Stop arrived', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')
    const prompt = runtime.sessions.prompt.bind(runtime.sessions)
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    runtime.sessions.prompt = async (id, ...rest) => {
      if (id !== root.id) await gate
      return prompt(id, ...rest)
    }

    const asked = runtime.comms.askAgent(root.id, { agent: 'fake', prompt: 'slow' })
    await waitFor(() => childrenOf(runtime.sessions, root.id).length === 1, 'the child to exist')
    await runtime.sessions.cancel(root.id)
    await turn.done
    release()
    await asked
    await settle(700)

    const [child] = childrenOf(runtime.sessions, root.id)
    expect(child?.status).toBe('idle')
    expect(runtime.sessions.events(child?.id ?? '').findLast((e) => e.kind === 'status')).toMatchObject({ status: { stopReason: 'cancelled' } })
    expect(runtime.comms.messages().filter((m) => m.kind === 'result')).toEqual([])
  })

  it('refuses the tool calls of a session that is not running a turn, such as one that reach the server after the stop', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const comms = runtime.host.service(AgentCommsService)
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')
    expect(comms).toBeInstanceOf(Comms)
    if (!(comms instanceof Comms)) return
    expect(comms.refuseUnlessRunning(root.id)).toBeUndefined()

    await runtime.sessions.cancel(root.id)
    await turn.done

    expect(comms.refuseUnlessRunning(root.id)).toMatchObject({ ok: false, text: expect.stringContaining('is not running a turn') as unknown })
  })

  it('answers an error to the handoff, assign and send_message that reach the server after the Stop, and starts nothing', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const other = await newRoot(runtime)
    const [server] = runtime.mcp.forSession({ id: SessionId.parse(root.id), agent: 'fake' })
    if (server === undefined || !('type' in server) || server.type !== 'http') throw new Error('no http MCP server was offered')
    const call = async (name: string, args: Record<string, unknown>): Promise<string> => {
      const response = await fetch(server.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      return response.text()
    }
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')
    await runtime.sessions.cancel(root.id)
    await turn.done

    const answers = [
      await call('handoff', { agent: 'fake', prompt: 'slow' }),
      await call('assign', { agent: 'fake', prompt: 'slow' }),
      await call('send_message', { message: 'late', to: other.id }),
    ]

    for (const answer of answers) expect(answer).toContain('is not running a turn')
    expect(childrenOf(runtime.sessions, root.id)).toEqual([])
    expect(runtime.comms.messages()).toEqual([])
  })

  it('leaves a child that an earlier turn started', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const childId = await assignedWhileRunning(runtime, root.id)
    await waitFor(() => hasDelta(runtime, childId), 'the child to stream')
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')

    await runtime.sessions.cancel(root.id)
    await turn.done

    expect(runtime.sessions.get(childId)?.status).toBe('running')
    await waitFor(() => runtime.sessions.get(childId)?.status === 'idle', 'the child to finish by itself')
    expect(runtime.sessions.events(childId).findLast((e) => e.kind === 'status')).toMatchObject({ status: { stopReason: 'end_turn' } })
  })
})

describe('Stop with messages waiting for the stopped session', () => {
  it('holds them, starts no turn by itself, and delivers them after the next turn the user starts', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const sender = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'sender' }, { parent: root.id })
    const turn = await runtime.sessions.prompt(root.id, 'slow')
    await waitFor(() => hasDelta(runtime, root.id), 'the parent to stream')
    const sent = await runtime.comms.sendFromUser(sender.id, { to: root.id, message: 'ping from the child' })
    if (!sent.ok) throw new Error(sent.text)
    expect(sent.value.state).toBe('queued')

    await runtime.sessions.cancel(root.id)
    await turn.done
    await settle(300)

    expect(runtime.comms.messages()).toMatchObject([{ id: sent.value.id, state: 'held' }])
    expect(userTexts(runtime.sessions, root.id)).toEqual(['slow'])
    expect(runtime.sessions.get(root.id)?.status).toBe('idle')

    await (await runtime.sessions.prompt(root.id, 'pong')).done
    await waitFor(() => runtime.comms.messages().every((m) => m.state === 'delivered'), 'the held message to be delivered')
    expect(userTexts(runtime.sessions, root.id)).toHaveLength(3)
  })
})
