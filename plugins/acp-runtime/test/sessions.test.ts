import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import { Adapter } from '../src/adapter.ts'
import { AgentRegistry, SessionError, SessionService } from '../src/index.ts'
import { SessionStore } from '../src/store.ts'
import { boot, kinds, removeDir, tempDir, waitFor } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-runtime-')
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
})

async function start(env: NodeJS.ProcessEnv = {}): Promise<Runtime> {
  const runtime = await boot(dir, env)
  running.push(runtime)
  return runtime
}

async function stop(runtime: Runtime): Promise<void> {
  running.splice(running.indexOf(runtime), 1)
  await runtime.sessions.close()
  await runtime.host.dispose()
}

const newFake = (runtime: Runtime, title?: string) =>
  runtime.sessions.create({ agent: 'fake', cwd: '/work', ...(title ? { title } : {}) })

function pendingRequest(events: readonly TranscriptEvent[]) {
  const request = events.find((e) => e.kind === 'permission.request')
  if (request?.kind !== 'permission.request') throw new Error('no permission.request yet')
  return request
}

describe('removing a session', () => {
  it('deletes an idle session, tells the removal listeners, and refuses a running one', async () => {
    const runtime = await start()
    const removed: string[] = []
    runtime.sessions.onSessionRemoved((id) => removed.push(id))
    const idle = await newFake(runtime, 'idle')
    const busy = await newFake(runtime, 'busy')
    await runtime.sessions.prompt(busy.id, 'slow')
    await waitFor(() => runtime.sessions.get(busy.id)?.status === 'running', 'running')

    expect(() => { runtime.sessions.remove(busy.id) }).toThrow(new SessionError('conflict', 'stop the session before deleting it'))
    runtime.sessions.remove(idle.id)

    expect(removed).toEqual([idle.id])
    expect(runtime.sessions.list().map((s) => s.title)).toEqual(['busy'])
    expect(() => { runtime.sessions.markSeen(idle.id) }).toThrow(/no session/)
    await runtime.sessions.cancel(busy.id)
  })
})

describe('prompting a fake agent session', () => {
  it('turns "pong" into an assistant event with text "pong" and a final idle status with end_turn', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const { id } = await newFake(runtime)

    const turn = await sessions.prompt(id, 'pong')
    const result = await turn.done

    expect(result).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    const events = sessions.events(id)
    expect(kinds(events)).toEqual(['user', 'status', 'assistant.delta', 'assistant.delta', 'usage', 'assistant', 'status'])
    expect(events.find((e) => e.kind === 'assistant')).toMatchObject({ text: 'pong' })
    expect(events.at(-1)).toMatchObject({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(sessions.get(id)).toMatchObject({ status: 'idle', agent: 'fake', started: true, usage: { used: 120, size: 200000 } })
  })

  it('advertises _meta.terminal_output, so the agent sends its command output as a display terminal on the tool call', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    await (await runtime.sessions.prompt(id, 'termout')).done

    const events = runtime.sessions.events(id)
    const terminals = events.flatMap((e) => (e.kind === 'tool.update' && e.terminal ? [e.terminal] : []))
    expect(terminals.map((t) => t.data ?? null)).toEqual([null, '\u001b[32mTERMINAL-MARKER\u001b[0m first\r\n', '\u001b[31mred line\u001b[0m\r\n', null])
    expect(terminals.at(-1)?.exit).toEqual({ code: 0, signal: null })
    expect(events.find((e) => e.kind === 'tool.end')).toMatchObject({ ok: true, output: 'TERMINAL-MARKER first\r\nred line\r\n' })
  })

  it('refuses a second prompt while one runs', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'slow')
    await expect(runtime.sessions.prompt(id, 'pong')).rejects.toMatchObject({
      name: 'SessionError',
      code: 'conflict',
      message: 'session is running; "prompt" is not allowed',
    })
    await runtime.sessions.cancel(id)
    await turn.done
  })

  it('stops a slow turn with cancelled when cancel arrives', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'slow')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')

    await runtime.sessions.cancel(id)
    const result = await turn.done

    expect(result).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    expect(runtime.sessions.events(id).at(-1)).toMatchObject({ kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } })
    expect(runtime.sessions.get(id)?.status).toBe('idle')
  })

  it('forces tool.end with ok false for a tool the agent never finished', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    await (await runtime.sessions.prompt(id, 'orphan')).done

    const ends = runtime.sessions.events(id).filter((e) => e.kind === 'tool.end')
    expect(ends).toMatchObject([{ ok: false, output: '', fullOutputLength: 0 }])
  })

  it('records a 2500-character tool output as a 2000-character preview with the full length', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    await (await runtime.sessions.prompt(id, 'big')).done

    const end = runtime.sessions.events(id).find((e) => e.kind === 'tool.end')
    expect(end).toMatchObject({ ok: true, fullOutputLength: 2500 })
    expect(end?.kind === 'tool.end' && end.output.length).toBe(2000)
  })

  it('shows a Codex systemError message as an error event', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    await (await runtime.sessions.prompt(id, 'syserr')).done
    expect(runtime.sessions.events(id).filter((e) => e.kind === 'error')).toMatchObject([
      { message: 'rate limit reached', source: 'agent' },
    ])
  })

  it('takes the agent title unless the user named the session', async () => {
    const runtime = await start()
    const free = await newFake(runtime)
    const named = await newFake(runtime, 'My name')

    await (await runtime.sessions.prompt(free.id, 'title')).done
    await (await runtime.sessions.prompt(named.id, 'title')).done

    expect(runtime.sessions.get(free.id)?.title).toBe('Fake title')
    expect(runtime.sessions.get(named.id)?.title).toBe('My name')
    expect(kinds(runtime.sessions.events(named.id))).not.toContain('title')
  })

  it('reports a failing prompt as an error event and a failed status, and the session can prompt again', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    const result = await (await runtime.sessions.prompt(id, 'fail now')).done

    expect(result).toMatchObject({ kind: 'failed' })
    expect(runtime.sessions.get(id)?.status).toBe('failed')
    expect(runtime.sessions.events(id).slice(-2)).toMatchObject([
      { kind: 'error', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ])

    await (await runtime.sessions.prompt(id, 'pong')).done
    expect(runtime.sessions.get(id)?.status).toBe('idle')
  })

  it('shows observers the failed status when it appends the idle event of a failed turn', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const statusAtIdle: string[] = []
    runtime.sessions.observe((sessionId, events) => {
      if (events.some((e) => e.kind === 'status' && e.status.state === 'idle')) statusAtIdle.push(runtime.sessions.get(sessionId)?.status ?? 'missing')
    })

    await (await runtime.sessions.prompt(id, 'fail now')).done

    expect(statusAtIdle).toEqual(['failed'])
  })

  it('fails the running turn when the adapter process dies, then recovers by loading the session', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    const result = await (await runtime.sessions.prompt(id, 'crash')).done

    expect(result).toMatchObject({ kind: 'failed' })
    expect(runtime.sessions.get(id)?.status).toBe('failed')
    expect(runtime.sessions.events(id).slice(-2)).toMatchObject([
      { kind: 'error', source: 'agent' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ])

    const again = await (await runtime.sessions.prompt(id, 'pong')).done
    expect(again).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    expect(runtime.sessions.events(id).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))).toEqual(['pong'])
  })
})

describe('permissions', () => {
  async function editTurn(runtime: Runtime) {
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'edit notes')
    await waitFor(() => runtime.sessions.get(id)?.status === 'needs-permission', 'needs-permission')
    return { id, turn, request: pendingRequest(runtime.sessions.events(id)) }
  }

  it('asks, and answering allow_once completes the tool and picks the option by kind', async () => {
    const runtime = await start()
    const { id, turn, request } = await editTurn(runtime)
    expect(request.options.map((o) => `${o.kind}:${o.optionId}`)).toEqual(['allow_once:opt-yes', 'allow_always:opt-always', 'reject_once:opt-no'])

    runtime.sessions.answerPermission(id, request.requestId, 'allow_once')
    await turn.done

    const events = runtime.sessions.events(id)
    expect(events.filter((e) => e.kind === 'permission.resolved')).toMatchObject([
      { requestId: request.requestId, outcome: { outcome: 'selected', kind: 'allow_once' } },
    ])
    expect(events.filter((e) => e.kind === 'tool.end')).toMatchObject([{ toolCallId: request.toolCallId, ok: true }])
    const update = events.filter((e) => e.kind === 'tool.update').at(-1)
    expect(update).toMatchObject({ content: [{ type: 'diff', path: 'notes.txt', oldText: 'hello', newText: 'hello world' }] })
    expect(runtime.sessions.get(id)?.status).toBe('idle')
  })

  it('answering reject_once ends the tool with ok false', async () => {
    const runtime = await start()
    const { id, turn, request } = await editTurn(runtime)

    runtime.sessions.answerPermission(id, request.requestId, 'reject_once')
    await turn.done

    expect(runtime.sessions.events(id).filter((e) => e.kind === 'tool.end')).toMatchObject([{ ok: false }])
  })

  it('refuses a kind the request did not offer, and an unknown request', async () => {
    const runtime = await start()
    const { id, turn, request } = await editTurn(runtime)

    expect(() => {
      runtime.sessions.answerPermission(id, request.requestId, 'reject_always')
    }).toThrow(new SessionError('bad-request', `request ${request.requestId} offers no reject_always option`))
    expect(() => {
      runtime.sessions.answerPermission(id, 'nope', 'allow_once')
    }).toThrow(new SessionError('not-found', 'no pending permission request nope'))
    expect(runtime.sessions.get(id)?.status).toBe('needs-permission')

    runtime.sessions.answerPermission(id, request.requestId, 'allow_once')
    await turn.done
  })

  it('cancelling while a request is pending resolves it as cancelled', async () => {
    const runtime = await start()
    const { id, turn } = await editTurn(runtime)

    await runtime.sessions.cancel(id)
    const result = await turn.done

    expect(result).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    const events = runtime.sessions.events(id)
    expect(events.filter((e) => e.kind === 'permission.resolved')).toMatchObject([{ outcome: { outcome: 'cancelled' } }])
    expect(events.filter((e) => e.kind === 'tool.end')).toMatchObject([{ ok: false }])
  })

  it('answers cancelled at once a request that crosses Stop on the pipe, and ends the turn when the agent waits for it', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'ask after-stop wait')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the agent to be ready for Stop')

    await runtime.sessions.cancel(id)
    const result = await Promise.race([turn.done, new Promise((resolve) => setTimeout(resolve, 3000, 'still waiting'))])

    expect(result).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    expect(kinds(runtime.sessions.events(id))).not.toContain('permission.request')
    expect(runtime.sessions.get(id)?.status).toBe('idle')
  })

  it('leaves no request pending when the agent ends the turn after a request that crossed Stop', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'ask after-stop abandon')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the agent to be ready for Stop')

    await runtime.sessions.cancel(id)
    await turn.done

    expect(kinds(runtime.sessions.events(id))).not.toContain('permission.request')
    expect(runtime.sessions.get(id)?.status).toBe('idle')
    expect(await (await runtime.sessions.prompt(id, 'pong')).done).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
  })

  it('resolves every pending request as cancelled when the turn ends without an answer', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    const result = await (await runtime.sessions.prompt(id, 'ask now abandon')).done

    expect(result).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    const events = runtime.sessions.events(id)
    const request = pendingRequest(events)
    expect(events.filter((e) => e.kind === 'permission.resolved')).toMatchObject([{ requestId: request.requestId, outcome: { outcome: 'cancelled' } }])
    expect(events.findIndex((e) => e.kind === 'permission.resolved')).toBeLessThan(events.findIndex((e) => e.kind === 'status' && e.status.state === 'idle'))
    expect(() => {
      runtime.sessions.answerPermission(id, request.requestId, 'allow_once')
    }).toThrow(new SessionError('not-found', `no pending permission request ${request.requestId}`))
  })

  it('does not carry a Stop over to the next turn', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const first = await runtime.sessions.prompt(id, 'slow')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')
    await runtime.sessions.cancel(id)
    await first.done

    const second = await runtime.sessions.prompt(id, 'edit notes')
    await waitFor(() => runtime.sessions.get(id)?.status === 'needs-permission', 'needs-permission')
    const request = pendingRequest(runtime.sessions.events(id))
    runtime.sessions.answerPermission(id, request.requestId, 'allow_once')

    expect(await second.done).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
  })
})

describe('restart and session/load', () => {
  it('lists sessions from disk as closed and replays their events', async () => {
    const first = await start()
    const { id } = await newFake(first)
    await (await first.sessions.prompt(id, 'pong')).done
    const before = first.sessions.events(id)
    await stop(first)

    const second = await start()

    expect(second.sessions.list().map((s) => [s.id, s.status])).toEqual([[id, 'closed']])
    expect(second.sessions.events(id)).toEqual(before)
  })

  it('makes a prompt that arrives while session/load is in progress wait for the load instead of failing on a closed session', async () => {
    const first = await start()
    const { id } = await newFake(first)
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    const second = await start()
    const register = Object.getOwnPropertyDescriptor(Adapter.prototype, 'register')?.value as Adapter['register']
    let racing: ReturnType<typeof second.sessions.prompt> | undefined
    const spy = vi.spyOn(Adapter.prototype, 'register').mockImplementation(function (this: Adapter, ...args) {
      const detach = register.apply(this, args)
      racing ??= second.sessions.prompt(id, 'while loading')
      return detach
    })

    try {
      await second.sessions.load(id)
    } finally {
      spy.mockRestore()
    }

    await expect((await (racing ?? Promise.reject(new Error('the load never attached')))).done).resolves.toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    expect(second.sessions.get(id)?.status).toBe('idle')
    expect(second.sessions.events(id).flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual(['pong', 'while loading'])
  })

  it('does not duplicate events when the session is loaded and replayed', async () => {
    const first = await start()
    const { id } = await newFake(first)
    await (await first.sessions.prompt(id, 'pong')).done
    const before = first.sessions.events(id).length
    await stop(first)

    const second = await start()
    await second.sessions.load(id)

    expect(second.sessions.get(id)?.status).toBe('idle')
    expect(second.sessions.events(id).length).toBe(before)
    await (await second.sessions.prompt(id, 'pong')).done
    const events = second.sessions.events(id)
    expect(events.flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual(['pong', 'pong'])
    expect(events.filter((e) => e.kind === 'assistant').length).toBe(2)
  })

  it('rebuilds the transcript from the replay when the stored events are gone', async () => {
    const first = await start()
    const { id } = await newFake(first)
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    await rm(join(dir, 'sessions', `${id}.events.jsonl`))

    const second = await start()
    expect(second.sessions.events(id)).toEqual([])
    await second.sessions.load(id)

    expect(kinds(second.sessions.events(id))).toEqual(['user', 'assistant.delta', 'assistant.delta', 'assistant'])
    expect(second.sessions.events(id).find((e) => e.kind === 'user')).toMatchObject({ text: 'pong' })
  })

  it('puts the chosen model back after the agent resets it on load', async () => {
    const first = await start()
    const { id } = await newFake(first)
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await stop(first)

    const second = await start()
    await (await second.sessions.prompt(id, 'which model')).done

    expect(second.sessions.get(id)?.config).toEqual({ model: 'fake-smart' })
    expect(second.sessions.events(id).find((e) => e.kind === 'assistant')).toMatchObject({ text: 'model: fake-smart' })
  })
})

describe('close', () => {
  it('lets a running turn write its last events before it returns, and writes nothing afterwards', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    await runtime.sessions.prompt(id, 'slow')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')

    await runtime.sessions.close()
    const atClose = runtime.sessions.events(id).length
    await new Promise((resolve) => setTimeout(resolve, 400))

    expect(runtime.sessions.events(id).length).toBe(atClose)
    expect(runtime.sessions.events(id).slice(-2)).toMatchObject([
      { kind: 'error', source: 'agent' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ])
    const onDisk = (await readFile(join(dir, 'sessions', `${id}.events.jsonl`), 'utf8')).trim().split('\n')
    expect(onDisk.length).toBe(atClose)
  })
})

describe('a lost adapter', () => {
  it('closes the idle sessions that shared it, and they load again on the next prompt', async () => {
    const runtime = await start()
    const idle = await newFake(runtime)
    const doomed = await newFake(runtime)
    await (await runtime.sessions.prompt(idle.id, 'pong')).done

    await (await runtime.sessions.prompt(doomed.id, 'crash')).done

    expect(runtime.sessions.get(idle.id)?.status).toBe('closed')
    expect(runtime.sessions.get(doomed.id)?.status).toBe('failed')
    await (await runtime.sessions.prompt(idle.id, 'pong')).done
    expect(runtime.sessions.get(idle.id)?.status).toBe('idle')
  })

  it('marks a session gone when the agent no longer knows it', async () => {
    const first = await start()
    const { id } = await newFake(first)
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    await rm(join(dir, 'fake-agent'), { recursive: true })

    const second = await start()
    await expect(second.sessions.load(id)).rejects.toMatchObject({ code: 'agent-unavailable' })

    expect(second.sessions.get(id)).toMatchObject({ gone: true, status: 'closed' })
    expect(second.sessions.events(id).at(-1)).toMatchObject({ kind: 'error', source: 'agent' })
    await expect(second.sessions.prompt(id, 'pong')).rejects.toMatchObject({ code: 'conflict', message: 'the agent no longer has this session' })
  })
})

describe('session title', () => {
  it('becomes the first prompt line, and a later prompt does not change it', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    expect(runtime.sessions.get(id)?.title).toBe('New session')

    await (await runtime.sessions.prompt(id, 'pong\nand the rest')).done
    expect(runtime.sessions.get(id)?.title).toBe('pong')

    await (await runtime.sessions.prompt(id, 'something else')).done
    expect(runtime.sessions.get(id)?.title).toBe('pong')
  })

  it('stays as the caller set it when the title is locked', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime, 'Chosen')
    await (await runtime.sessions.prompt(id, 'pong')).done
    expect(runtime.sessions.get(id)?.title).toBe('Chosen')
  })
})

describe('runningSince', () => {
  it('is the prompt time while a turn runs and absent before and after', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    expect(runtime.sessions.get(id)).not.toHaveProperty('runningSince')

    const turn = await runtime.sessions.prompt(id, 'slow')
    const during = runtime.sessions.get(id)
    expect(during?.status).toBe('running')
    expect(during?.runningSince).toMatch(/^\d{4}-\d\d-\d\dT/)

    await runtime.sessions.cancel(id)
    await turn.done
    expect(runtime.sessions.get(id)).not.toHaveProperty('runningSince')
  })
})

describe('unseen', () => {
  it('is set when a turn ends and cleared by markSeen', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    expect(runtime.sessions.get(id)?.unseen).toBe(false)

    await (await runtime.sessions.prompt(id, 'pong')).done
    expect(runtime.sessions.get(id)?.unseen).toBe(true)

    runtime.sessions.markSeen(id)
    expect(runtime.sessions.get(id)?.unseen).toBe(false)

    await (await runtime.sessions.prompt(id, 'pong')).done
    expect(runtime.sessions.get(id)?.unseen).toBe(true)
  })

  it('is set when a turn fails', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    await (await runtime.sessions.prompt(id, 'fail')).done
    expect(runtime.sessions.get(id)?.unseen).toBe(true)
  })
})

describe('unseen with a frozen clock', () => {
  it('orders finish and seen strictly although every timestamp is the same millisecond', async () => {
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const store = await SessionStore.open({ dir })
    const sessions = new SessionService({ store, agents, clock: () => 1_000 })
    try {
      const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })

      await (await sessions.prompt(id, 'pong')).done
      expect(sessions.get(id)?.unseen).toBe(true)

      sessions.markSeen(id)
      expect(sessions.get(id)?.unseen).toBe(false)

      await (await sessions.prompt(id, 'pong')).done
      expect(sessions.get(id)?.unseen).toBe(true)

      sessions.markSeen(id)
      expect(sessions.get(id)?.unseen).toBe(false)
    } finally {
      await sessions.close()
    }
  })
})

describe('create', () => {
  it('refuses an agent whose binary is not installed', async () => {
    const runtime = await start({ PATH: '/nonexistent' })
    await expect(runtime.sessions.create({ agent: 'dsh', cwd: '/work' })).rejects.toMatchObject({
      code: 'agent-unavailable',
      message: 'dsh is not installed',
    })
  })

  it('refuses the fake agent unless MISHU_DEV_FAKE_AGENT=1', async () => {
    const { PATH } = process.env
    const runtime = await start({ MISHU_DEV_FAKE_AGENT: '0', ...(PATH ? { PATH } : {}) })
    await expect(runtime.sessions.create({ agent: 'fake', cwd: '/work' })).rejects.toMatchObject({ code: 'not-found', message: 'unknown agent fake' })
  })
})
