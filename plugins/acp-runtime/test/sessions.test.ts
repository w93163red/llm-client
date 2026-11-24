import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync as writeFileSyncNow } from 'node:fs'
import { open, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { methods } from '@agentclientprotocol/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import { Adapter } from '../src/adapter.ts'
import { AgentRegistry, AttachmentsService, NO_ATTACHMENTS, SessionError, SessionService, TranscriptWriteError } from '../src/index.ts'
import { SessionStore } from '../src/store.ts'
import { boot, kinds, removeDir, tempDir, distinctPdf, distinctPng, waitFor } from './helpers.ts'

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

describe('a session marked as waiting for the user', () => {
  it('carries the reason in its view next to its status until the mark is cleared', async () => {
    const runtime = await start()
    const session = await newFake(runtime, 'run')

    runtime.sessions.setWaiting(session.id, 'new data')
    expect(runtime.sessions.get(session.id)).toMatchObject({ status: 'idle', waitingFor: 'new data' })
    expect(runtime.sessions.list().map((s) => s.waitingFor)).toEqual(['new data'])

    runtime.sessions.setWaiting(session.id, undefined)
    expect(runtime.sessions.get(session.id)?.waitingFor).toBeUndefined()
  })

  it('names the page a click opens only while it waits, and refuses an address that is not a plugin page', async () => {
    const runtime = await start()
    const session = await newFake(runtime, 'run')
    const page = '#/page/paper-pipeline/runs/r1/decision'

    runtime.sessions.setWaitingAt(session.id, page)
    expect(runtime.sessions.get(session.id)?.waitingAt).toBeUndefined()

    runtime.sessions.setWaiting(session.id, 'new data')
    expect(runtime.sessions.get(session.id)).toMatchObject({ waitingFor: 'new data', waitingAt: page })

    runtime.sessions.setWaiting(session.id, undefined)
    expect(runtime.sessions.get(session.id)?.waitingAt).toBeUndefined()

    expect(() => { runtime.sessions.setWaitingAt(session.id, '#/settings') }).toThrow()
    runtime.sessions.setWaitingAt(session.id, undefined)
    runtime.sessions.setWaiting(session.id, 'new data')
    expect(runtime.sessions.get(session.id)?.waitingAt).toBeUndefined()
  })

  it('is not stored: a restart starts without it', async () => {
    const runtime = await start()
    const session = await newFake(runtime, 'run')
    runtime.sessions.setWaiting(session.id, 'new data')
    await stop(runtime)

    const again = await start()

    expect(again.sessions.get(session.id)).toMatchObject({ status: 'closed' })
    expect(again.sessions.get(session.id)?.waitingFor).toBeUndefined()
  })
})

describe('removing a session', () => {
  it('deletes an idle session, tells the removal listeners, and refuses a running one', async () => {
    const runtime = await start()
    const removed: string[] = []
    runtime.sessions.onSessionRemoved((id) => removed.push(id))
    const idle = await newFake(runtime, 'idle')
    const busy = await newFake(runtime, 'busy')
    await runtime.sessions.prompt(busy.id, 'slow')
    await waitFor(() => runtime.sessions.get(busy.id)?.status === 'running', 'running')

    await expect(runtime.sessions.delete(busy.id)).rejects.toEqual(new SessionError('conflict', 'stop the session before deleting it'))
    await runtime.sessions.delete(idle.id)

    expect(removed).toEqual([idle.id])
    expect(runtime.sessions.list().map((s) => s.title)).toEqual(['busy'])
    expect(() => { runtime.sessions.markSeen(idle.id) }).toThrow(/no session/)
    await runtime.sessions.cancel(busy.id)
  })
})

describe('renaming a session', () => {
  it('sets the title, writes a title event for the open transcript, keeps it across the first prompt and a restart, and refuses an unknown id', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)

    runtime.sessions.rename(id, 'Release notes')
    await (await runtime.sessions.prompt(id, 'pong')).done

    expect(runtime.sessions.get(id)).toMatchObject({ title: 'Release notes', titleLocked: true })
    expect(runtime.sessions.events(id).filter((e) => e.kind === 'title')).toMatchObject([{ text: 'Release notes' }])
    expect(() => { runtime.sessions.rename('nobody', 'x') }).toThrow(/no session/)
    await stop(runtime)
    const again = await start()
    expect(again.sessions.get(id)?.title).toBe('Release notes')
  })
})

describe('prompting a fake agent session', () => {
  it('keeps the last reported cost when a later usage update reports none', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const { id } = await newFake(runtime)

    await (await sessions.prompt(id, 'pong cost 0.25')).done
    expect(sessions.get(id)?.usage).toMatchObject({ used: 120, cost: 0.25 })
    await (await sessions.prompt(id, 'pong')).done

    expect(sessions.get(id)?.usage).toMatchObject({ used: 120, cost: 0.25 })
  })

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

describe('Stop with an agent that keeps sending after session/cancel', () => {
  const lateOutput = (runtime: Runtime, id: string) => {
    const events = runtime.sessions.events(id)
    const stoppedAt = events.findIndex((e) => e.kind === 'status' && e.status.state === 'idle')
    return events.slice(stoppedAt + 1).filter((e) => e.kind === 'assistant.delta' || e.kind === 'assistant' || e.kind === 'reasoning.delta' || e.kind === 'tool.start' || e.kind === 'tool.update' || e.kind === 'tool.end' || e.kind === 'plan')
  }

  it('ends the turn at once and appends no text, thought or tool output after the stop', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'ignore-stop 800')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')

    await runtime.sessions.cancel(id)

    expect(runtime.sessions.get(id)?.status).toBe('idle')
    expect(runtime.sessions.events(id).at(-1)).toMatchObject({ kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } })
    const countAtStop = runtime.sessions.events(id).length
    expect(await turn.done).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    expect(lateOutput(runtime, id)).toEqual([])
    expect(runtime.sessions.events(id).slice(countAtStop)).toEqual([])
    expect(runtime.sessions.events(id).filter((e) => e.kind === 'tool.end')).toMatchObject([{ ok: false }])
  })

  it('holds the next prompt until the agent has answered the stopped one, and keeps the old output out of the new turn', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const first = await runtime.sessions.prompt(id, 'ignore-stop 600')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')
    await runtime.sessions.cancel(id)

    const second = await runtime.sessions.prompt(id, 'pong')
    expect(await first.done).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    expect(await second.done).toEqual({ kind: 'stopped', stopReason: 'end_turn' })

    const events = runtime.sessions.events(id)
    const secondUser = events.findLastIndex((e) => e.kind === 'user')
    const text = events.slice(secondUser).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))
    expect(text).toEqual(['pong'])
    expect(lateOutput(runtime, id).filter((e) => events.indexOf(e) < secondUser)).toEqual([])
  })
})

describe('a message delivered while Stop is waiting for the agent', () => {
  it('starts only after the agent has answered the stopped prompt, and carries none of its output', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const first = await runtime.sessions.prompt(id, 'ignore-stop 600')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')
    await runtime.sessions.cancel(id)

    const offer = await runtime.sessions.promptIfIdle(id, 'pong')

    expect(offer.kind).toBe('started')
    if (offer.kind !== 'started') return
    expect(await first.done).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    expect(await offer.turn.done).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    const events = runtime.sessions.events(id)
    const user = events.findLastIndex((e) => e.kind === 'user')
    expect(events.slice(user).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))).toEqual(['pong'])
  })
})

describe('Stop on an agent that leaves a running command behind', () => {
  const alive = (pattern: string): boolean => {
    try {
      execFileSync('pgrep', ['-f', pattern])
      return true
    } catch {
      return false
    }
  }
  const newCodex = (runtime: Runtime) => runtime.sessions.create({ agent: 'codex', cwd: '/work', title: 'codex' })
  const command = `sleep ${String(30000 + Math.floor(Math.random() * 60000))}`
  afterEach(() => {
    try {
      execFileSync('pkill', ['-f', command])
    } catch {
      return
    }
  })

  it('closes the agent session so the command ends, then reopens it for the next prompt without repeating the history', async () => {
    const runtime = await start({ MISHU_DEV_FAKE_CODEX: '1' })
    const { id } = await newCodex(runtime)
    await (await runtime.sessions.prompt(id, 'pong')).done
    const turn = await runtime.sessions.prompt(id, `run-shell ${command}`)
    await waitFor(() => alive(command) && runtime.sessions.events(id).some((e) => e.kind === 'tool.start'), 'the command to run')

    await runtime.sessions.cancel(id)
    expect(await turn.done).toEqual({ kind: 'stopped', stopReason: 'cancelled' })

    expect(alive(command)).toBe(false)
    expect(runtime.sessions.get(id)?.status).toBe('closed')
    const before = runtime.sessions.events(id).length
    expect(await (await runtime.sessions.prompt(id, 'pong')).done).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    const events = runtime.sessions.events(id)
    expect(events.flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual(['pong', `run-shell ${command}`, 'pong'])
    expect(events.slice(before).filter((e) => e.kind === 'assistant')).toMatchObject([{ text: 'pong' }])
  })

  it('starts a prompt typed while Stop is still closing the agent session', async () => {
    const runtime = await start({ MISHU_DEV_FAKE_CODEX: '1' })
    const { id } = await newCodex(runtime)
    await (await runtime.sessions.prompt(id, 'pong')).done
    const turn = await runtime.sessions.prompt(id, `run-shell ${command}`)
    await waitFor(() => alive(command) && runtime.sessions.events(id).some((e) => e.kind === 'tool.start'), 'the command to run')

    const stopping = runtime.sessions.cancel(id)
    const next = await runtime.sessions.prompt(id, 'pong')
    await stopping
    await turn.done

    expect(await next.done).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    expect(alive(command)).toBe(false)
  })

  it('leaves the session open when no command was running', async () => {
    const runtime = await start({ MISHU_DEV_FAKE_CODEX: '1' })
    const { id } = await newCodex(runtime)
    const turn = await runtime.sessions.prompt(id, 'slow')
    await waitFor(() => runtime.sessions.events(id).some((e) => e.kind === 'assistant.delta'), 'the first delta')

    await runtime.sessions.cancel(id)
    await turn.done

    expect(runtime.sessions.get(id)?.status).toBe('idle')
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

describe('text that arrives after the turn ended', () => {
  it('closes the message once the text stops, so no streaming message is left open (GWF2)', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime, 'late')

    await (await runtime.sessions.prompt(id, 'run-agent-work late')).done
    const idle = runtime.sessions.events(id).findLastIndex((e) => e.kind === 'status' && e.status.state === 'idle')
    await waitFor(() => runtime.sessions.events(id).some((e, i) => i > idle && e.kind === 'assistant' && e.text.includes('The background subagent reported')), 'the late text to close')

    const events = runtime.sessions.events(id)
    const late = events.slice(idle + 1)
    expect(late.some((e) => e.kind === 'assistant.delta')).toBe(true)
    const deltas = new Set(late.flatMap((e) => (e.kind === 'assistant.delta' ? [e.messageId] : [])))
    const closed = new Set(late.flatMap((e) => (e.kind === 'assistant' ? [e.messageId] : [])))
    expect(closed).toEqual(deltas)
    expect(events.filter((e) => e.kind === 'status' && e.status.state === 'idle')).toHaveLength(1)
  })

  it('leaves the message open when the user starts the next turn before the text pauses', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime, 'late')

    await (await runtime.sessions.prompt(id, 'run-agent-work late')).done
    const idle = runtime.sessions.events(id).findLastIndex((e) => e.kind === 'status' && e.status.state === 'idle')
    await waitFor(() => runtime.sessions.events(id).slice(idle + 1).some((e) => e.kind === 'assistant.delta'), 'the late text to start')
    const next = await runtime.sessions.prompt(id, 'run-agent-work hold')
    await new Promise((resolve) => setTimeout(resolve, 500))

    const events = runtime.sessions.events(id)
    const running = events.findLastIndex((e) => e.kind === 'status' && e.status.state === 'running')
    expect(events.slice(running).some((e) => e.kind === 'assistant')).toBe(false)
    await runtime.sessions.cancel(id)
    await next.done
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

describe('a prompt that carries a comms message id', () => {
  it('writes the user event with the id to disk before the agent is prompted, and starts only after that write', async () => {
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const store = await SessionStore.open({ dir })
    const onDisk: string[] = []
    const sessions = new SessionService({
      store,
      agents,
      beforeCommsPrompt: (id, commsId) => {
        const lines = readFileSync(join(dir, 'sessions', `${id}.events.jsonl`), 'utf8').trim().split('\n')
        onDisk.push(...lines.map((line) => JSON.parse(line) as TranscriptEvent).flatMap((e) => (e.kind === 'user' && e.commsId === commsId ? [e.text] : [])))
      },
    })
    try {
      const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })

      const offer = await sessions.promptIfIdle(id, 'pong', 'm-1')
      expect(offer.kind).toBe('started')
      expect(onDisk).toEqual(['pong'])
      if (offer.kind === 'started') await offer.turn.done
      expect(sessions.events(id).flatMap((e) => (e.kind === 'user' ? [e.commsId] : []))).toEqual(['m-1'])
      expect(kinds(sessions.events(id))).toContain('assistant')

      await (await sessions.prompt(id, 'pong')).done
      expect(onDisk).toEqual(['pong'])
    } finally {
      await sessions.close()
    }
  })

  it('sends the agent nothing and shows no event while the user event write is still pending', async () => {
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const store = await SessionStore.open({ dir })
    const sessions = new SessionService({ store, agents })
    const slowDisk = Promise.withResolvers<undefined>()
    try {
      const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
      const synced = store.syncEvents.bind(store)
      store.syncEvents = async (session) => {
        await slowDisk.promise
        await synced(session)
      }

      const shown: string[] = []
      sessions.subscribe(id, (events) => shown.push(...kinds(events)))
      const offer = sessions.promptIfIdle(id, 'pong', 'm-1')
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(kinds(sessions.events(id))).toEqual([])
      expect(shown).toEqual([])

      slowDisk.resolve(undefined)
      const started = await offer
      if (started.kind !== 'started') throw new Error(`expected a started turn, got ${started.kind}`)
      expect(shown.slice(0, 2)).toEqual(['user', 'status'])
      await started.turn.done
      expect(kinds(sessions.events(id))).toContain('assistant')
    } finally {
      slowDisk.resolve(undefined)
      await sessions.close()
    }
  })
})

describe('a comms prompt and the disk', () => {
  it('fsyncs the transcript, and the sessions folder once, before the agent is prompted', async () => {
    const probe = await open(join(dir, 'probe'), 'w')
    const sync = vi.spyOn(Object.getPrototypeOf(probe) as { sync: () => Promise<void> }, 'sync')
    await probe.close()
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const syncsAtPrompt: number[] = []
    const sessions = new SessionService({ store: await SessionStore.open({ dir }), agents, beforeCommsPrompt: () => syncsAtPrompt.push(sync.mock.calls.length) })
    try {
      const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
      for (const commsId of ['m-1', 'm-2']) {
        const offer = await sessions.promptIfIdle(id, 'pong', commsId)
        if (offer.kind === 'started') await offer.turn.done
      }
      await (await sessions.prompt(id, 'pong')).done

      expect(syncsAtPrompt).toEqual([2, 3])
      expect(sync).toHaveBeenCalledTimes(3)
    } finally {
      sync.mockRestore()
      await sessions.close()
    }
  })
})

describe('a comms prompt whose transcript write fails', () => {
  async function serviceWithBrokenTranscript() {
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const store = await SessionStore.open({ dir, onProblem: () => undefined })
    const sessions = new SessionService({ store, agents })
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    const eventsFile = join(dir, 'sessions', `${id}.events.jsonl`)
    await rm(eventsFile, { force: true })
    mkdirSync(eventsFile)
    return { sessions, id }
  }

  it('fails the offer, never prompts the agent, keeps the unsaved user event out of the transcript, and refuses the same message again', async () => {
    const { sessions, id } = await serviceWithBrokenTranscript()
    try {
      const offer = sessions.promptIfIdle(id, 'pong', 'm-1')

      await expect(offer).rejects.toThrow(TranscriptWriteError)
      await expect(offer).rejects.toThrow(/^the transcript write failed: EISDIR/)
      await waitFor(() => sessions.get(id)?.status === 'failed', 'the turn to fail')
      expect(kinds(sessions.events(id))).toEqual(['error', 'status'])
      expect(sessions.commsWrite(id, 'm-1').kind).toBe('failed')
      await expect(sessions.promptIfIdle(id, 'pong', 'm-1')).rejects.toThrow(TranscriptWriteError)
      expect(kinds(sessions.events(id))).toEqual(['error', 'status'])
    } finally {
      await sessions.close()
    }
  })

  it('answers a message already in the transcript with its time and starts no turn', async () => {
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const store = await SessionStore.open({ dir })
    const sessions = new SessionService({ store, agents })
    try {
      const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
      const first = await sessions.promptIfIdle(id, 'pong', 'm-1')
      if (first.kind !== 'started') throw new Error(`expected a started turn, got ${first.kind}`)
      await first.turn.done
      const before = sessions.events(id).length
      const at = sessions.events(id).find((e) => e.kind === 'user')?.ts

      expect(await sessions.promptIfIdle(id, 'pong', 'm-1')).toEqual({ kind: 'in-transcript', at })
      expect(sessions.events(id)).toHaveLength(before)
    } finally {
      await sessions.close()
    }
  })
})

describe('image attachments', () => {
  const eventsFile = (id: string) => join(dir, 'sessions', `${id}.events.jsonl`)
  const imageFiles = () => readdirSync(join(dir, 'attachments'))

  function upload(runtime: Runtime, seed: number) {
    const attachments = runtime.host.service(AttachmentsService)
    if (!attachments) throw new Error('no attachments service')
    return attachments.put(distinctPng(seed), 'image/png')
  }

  it('gives the agent the stored bytes, records only a reference, and keeps base64 out of the event log', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const image = upload(runtime, 1)

    const turn = await runtime.sessions.prompt(id, 'what is this', 'what is this', undefined, { ...NO_ATTACHMENTS, images: [image.id] })
    await turn.done
    await runtime.sessions.close()

    const events = runtime.sessions.events(id)
    expect(events.find((e) => e.kind === 'user')).toMatchObject({ text: 'what is this', images: [image] })
    expect(events.find((e) => e.kind === 'assistant')).toMatchObject({ text: `saw 1 image: image/png ${String(image.bytes)} bytes sha256 ${image.id}` })
    const log = await readFile(eventsFile(id), 'utf8')
    expect(log).not.toContain('data:')
    expect(log).not.toContain(distinctPng(1).toString('base64'))
  })

  it('sends an image with no text', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const image = upload(runtime, 2)
    await (await runtime.sessions.prompt(id, '', '', undefined, { ...NO_ATTACHMENTS, images: [image.id] })).done
    expect(runtime.sessions.events(id).find((e) => e.kind === 'assistant')).toMatchObject({ text: expect.stringContaining('saw 1 image') as unknown })
  })

  it('refuses an image id that is not stored, before the turn starts', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    await expect(runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, images: ['0'.repeat(64)] })).rejects.toMatchObject({ code: 'bad-request', message: `no stored image ${'0'.repeat(64)}` })
    expect(kinds(runtime.sessions.events(id))).toEqual([])
    expect(runtime.sessions.get(id)?.status).toBe('idle')
  })

  it('ends the turn as failed with the agent reason when the agent rejects the image', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const image = upload(runtime, 3)
    const result = await (await runtime.sessions.prompt(id, 'rejectimages please', 'rejectimages please', undefined, { ...NO_ATTACHMENTS, images: [image.id] })).done
    expect(result).toEqual({ kind: 'failed', message: 'Invalid request: The current model does not support image input' })
    expect(runtime.sessions.events(id).filter((e) => e.kind === 'error')).toMatchObject([{ source: 'prompt', message: 'Invalid request: The current model does not support image input' }])
  })

  it('keeps the thumbnail through a reload and adds no data: text, for Claude-style and Codex-style replay', async () => {
    for (const { agent, env } of [{ agent: 'fake', env: {} }, { agent: 'codex', env: { MISHU_DEV_FAKE_CODEX: '1' } }] as const) {
      await removeDir(dir)
      dir = await tempDir('mishu-runtime-')
      const first = await start(env)
      const { id } = await first.sessions.create({ agent, cwd: '/work' })
      const image = upload(first, 4)
      await (await first.sessions.prompt(id, 'look', 'look', undefined, { ...NO_ATTACHMENTS, images: [image.id] })).done
      const before = first.sessions.events(id)
      await stop(first)

      const second = await start(env)
      await second.sessions.load(id)
      await second.sessions.close()
      expect(second.sessions.events(id)).toEqual(before)
      expect(await readFile(eventsFile(id), 'utf8')).not.toContain('data:')
    }
  })

  it('maps a replayed Codex image the transcript lacks back to the stored file', async () => {
    const first = await start({ MISHU_DEV_FAKE_CODEX: '1' })
    const { id } = await first.sessions.create({ agent: 'codex', cwd: '/work' })
    const image = upload(first, 5)
    await (await first.sessions.prompt(id, 'look', 'look', undefined, { ...NO_ATTACHMENTS, images: [image.id] })).done
    await stop(first)
    const log = eventsFile(id)
    const kept = (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '' && !line.includes('"kind":"user"'))
    await writeFile(log, `${kept.join('\n')}\n`)
    await rm(join(dir, 'attachments'), { recursive: true })

    const second = await start({ MISHU_DEV_FAKE_CODEX: '1' })
    await second.sessions.load(id)
    const user = second.sessions.events(id).find((e) => e.kind === 'user')
    expect(user).toMatchObject({ text: 'look', images: [image] })
    expect(imageFiles()).toEqual([`${image.id}.png`])
    expect(await readFile(log, 'utf8')).not.toContain('data:')
  })

  it('deletes a session and its image, but keeps an image another session still uses', async () => {
    const runtime = await start()
    const a = await newFake(runtime, 'a')
    const b = await newFake(runtime, 'b')
    const shared = upload(runtime, 6)
    const only = upload(runtime, 7)
    await (await runtime.sessions.prompt(a.id, 'one', 'one', undefined, { ...NO_ATTACHMENTS, images: [shared.id, only.id] })).done
    await (await runtime.sessions.prompt(b.id, 'two', 'two', undefined, { ...NO_ATTACHMENTS, images: [shared.id] })).done

    const removed: string[] = []
    runtime.sessions.onSessionRemoved((id) => removed.push(id))
    await runtime.sessions.delete(a.id)

    expect(removed).toEqual([a.id])
    expect(imageFiles()).toEqual([`${shared.id}.png`])
    expect(runtime.sessions.get(a.id)).toBeUndefined()
    await runtime.sessions.close()
    expect(existsSync(eventsFile(a.id))).toBe(false)
    expect(existsSync(join(dir, 'sessions', `${a.id}.json`))).toBe(false)
  })

  it('refuses to delete a running session', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const turn = await runtime.sessions.prompt(id, 'slow')
    await expect(runtime.sessions.delete(id)).rejects.toMatchObject({ code: 'conflict', message: 'stop the session before deleting it' })
    await runtime.sessions.cancel(id)
    await turn.done
  })

  it('sweeps images no session uses, once they are older than the grace period, and does it again with nothing to do', async () => {
    const runtime = await start()
    const { id } = await newFake(runtime)
    const used = upload(runtime, 8)
    const stray = upload(runtime, 9)
    await (await runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, images: [used.id] })).done
    expect(runtime.sessions.sweepAttachments()).toBe(0)
    const old = new Date(Date.now() - 2 * 3_600_000)
    utimesSync(join(dir, 'attachments', `${stray.id}.png`), old, old)
    expect(runtime.sessions.sweepAttachments()).toBe(1)
    expect(runtime.sessions.sweepAttachments()).toBe(0)
    expect(imageFiles()).toEqual([`${used.id}.png`])
  })

  it('runs the sweep when the runtime starts', async () => {
    const orphan = '1'.repeat(64)
    const attachmentsDir = join(dir, 'attachments')
    mkdirSync(attachmentsDir, { recursive: true })
    writeFileSyncNow(join(attachmentsDir, `${orphan}.png`), distinctPng(20))
    const old = new Date(Date.now() - 2 * 3_600_000)
    utimesSync(join(attachmentsDir, `${orphan}.png`), old, old)
    await start()
    expect(imageFiles()).toEqual([])
  })
})

describe('PDF files and @ mentions in a prompt', () => {
  const eventsFile = (id: string) => join(dir, 'sessions', `${id}.events.jsonl`)
  const attachmentFiles = () => readdirSync(join(dir, 'attachments'))
  let project = ''

  beforeEach(async () => {
    project = await tempDir('mishu-project-')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSyncNow(join(project, 'src', 'a.ts'), 'export const a = 1\n')
    writeFileSyncNow(join(project, 'README.md'), '# readme\n')
  })
  afterEach(async () => {
    await removeDir(project)
  })

  function attachments(runtime: Runtime) {
    const store = runtime.host.service(AttachmentsService)
    if (!store) throw new Error('no attachments service')
    return store
  }

  const sessionIn = (runtime: Runtime) => runtime.sessions.create({ agent: 'fake', cwd: project })

  async function promptBlocks(send: () => Promise<unknown>) {
    const sent: unknown[] = []
    const realStart = Adapter.start.bind(Adapter)
    const start = vi.spyOn(Adapter, 'start').mockImplementation(async (...args) => {
      const adapter = await realStart(...args)
      const request = adapter.agent.request.bind(adapter.agent)
      vi.spyOn(adapter.agent, 'request').mockImplementation((method, params) => {
        if (method === methods.agent.session.prompt && typeof params === 'object' && params !== null && 'prompt' in params) sent.push(params.prompt)
        return request(method, params)
      })
      return adapter
    })
    try {
      await send()
    } finally {
      start.mockRestore()
    }
    return sent
  }

  it('sends the text, the image, a link to the stored PDF and a link to each mentioned file, in that order', async () => {
    const runtime = await start()
    const store = attachments(runtime)
    const png = store.put(distinctPng(1), 'image/png')
    const pdf = store.put(distinctPdf(1), 'application/pdf')
    const sent = await promptBlocks(async () => {
      const { id } = await sessionIn(runtime)
      await (
        await runtime.sessions.prompt(id, 'compare @src/a.ts', 'compare @src/a.ts', undefined, {
          images: [png.id],
          files: [{ id: pdf.id, name: 'paper.pdf' }],
          mentions: ['src/a.ts', './README.md', 'src/a.ts'],
        })
      ).done
    })

    expect(sent).toEqual([
      [
        { type: 'text', text: 'compare @src/a.ts' },
        { type: 'image', mimeType: 'image/png', data: distinctPng(1).toString('base64') },
        { type: 'resource_link', uri: pathToFileURL(join(dir, 'attachments', `${pdf.id}.pdf`)).href, name: 'paper.pdf', mimeType: 'application/pdf', size: pdf.bytes },
        { type: 'resource_link', uri: pathToFileURL(join(realpathSync(project), 'src', 'a.ts')).href, name: 'src/a.ts' },
        { type: 'resource_link', uri: pathToFileURL(join(realpathSync(project), 'README.md')).href, name: 'README.md' },
      ],
    ])
  })

  it('writes files and mentions on the user event, and leaves both out when there are none', async () => {
    const runtime = await start()
    const pdf = attachments(runtime).put(distinctPdf(2), 'application/pdf')
    const { id } = await sessionIn(runtime)
    await (await runtime.sessions.prompt(id, 'plain')).done
    await (await runtime.sessions.prompt(id, 'with', 'with', undefined, { ...NO_ATTACHMENTS, files: [{ id: pdf.id, name: 'paper.pdf' }], mentions: ['README.md'] })).done

    const users = runtime.sessions.events(id).filter((e) => e.kind === 'user')
    expect(users[0]).not.toHaveProperty('files')
    expect(users[0]).not.toHaveProperty('mentions')
    expect(users[1]).toMatchObject({ text: 'with', images: [], files: [{ id: pdf.id, mimeType: 'application/pdf', bytes: pdf.bytes, name: 'paper.pdf' }], mentions: ['README.md'] })
  })

  it('reduces a file name to its base name without path separators or control characters', async () => {
    const runtime = await start()
    const pdf = attachments(runtime).put(distinctPdf(3), 'application/pdf')
    const { id } = await sessionIn(runtime)
    await (await runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, files: [{ id: pdf.id, name: '../../etc/\u0007re\nport.pdf' }] })).done
    expect(runtime.sessions.events(id).find((e) => e.kind === 'user')).toMatchObject({ files: [{ name: 'report.pdf' }] })
  })

  it('refuses a file id that is not stored, one that is an image, and a mention that escapes, before any event is written', async () => {
    const runtime = await start()
    const png = attachments(runtime).put(distinctPng(4), 'image/png')
    const { id } = await sessionIn(runtime)
    const gone = '0'.repeat(64)
    await expect(runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, files: [{ id: gone, name: 'a.pdf' }] })).rejects.toMatchObject({ code: 'bad-request', message: `no stored file ${gone}` })
    await expect(runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, files: [{ id: png.id, name: 'a.pdf' }] })).rejects.toMatchObject({ code: 'bad-request', message: `no stored file ${png.id}` })
    await expect(runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, mentions: ['../x'] })).rejects.toMatchObject({ code: 'bad-request', message: '../x leaves the session folder' })
    expect(kinds(runtime.sessions.events(id))).toEqual([])
    expect(runtime.sessions.get(id)?.status).toBe('idle')
  })

  it('writes each mention once, as a path inside the folder with no ./ or doubled slash', async () => {
    const runtime = await start()
    const { id } = await sessionIn(runtime)
    await (await runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, mentions: ['./README.md', 'src//a.ts', 'README.md'] })).done
    expect(runtime.sessions.events(id).find((e) => e.kind === 'user')).toMatchObject({ mentions: ['README.md', 'src/a.ts'] })
  })

  it('refuses the id of a PDF given as an image', async () => {
    const runtime = await start()
    const pdf = attachments(runtime).put(distinctPdf(8), 'application/pdf')
    const { id } = await sessionIn(runtime)
    await expect(runtime.sessions.prompt(id, 'x', 'x', undefined, { ...NO_ATTACHMENTS, images: [pdf.id] })).rejects.toMatchObject({ code: 'bad-request', message: `no stored image ${pdf.id}` })
    expect(kinds(runtime.sessions.events(id))).toEqual([])
  })

  it('sends no text block for a prompt of a file alone', async () => {
    const runtime = await start()
    const pdf = attachments(runtime).put(distinctPdf(9), 'application/pdf')
    const sent = await promptBlocks(async () => {
      const { id } = await sessionIn(runtime)
      await (await runtime.sessions.prompt(id, '', '', undefined, { ...NO_ATTACHMENTS, files: [{ id: pdf.id, name: 'paper.pdf' }] })).done
    })
    expect(sent).toEqual([[{ type: 'resource_link', uri: pathToFileURL(join(dir, 'attachments', `${pdf.id}.pdf`)).href, name: 'paper.pdf', mimeType: 'application/pdf', size: pdf.bytes }]])
  })

  it('stores nothing when an agent replays a PDF where it should replay an image', async () => {
    const env = { MISHU_DEV_FAKE_CODEX: '1' }
    const first = await start(env)
    const { id } = await first.sessions.create({ agent: 'codex', cwd: project })
    const png = attachments(first).put(distinctPng(30), 'image/png')
    await (await first.sessions.prompt(id, 'look', 'look', undefined, { ...NO_ATTACHMENTS, images: [png.id] })).done
    await stop(first)
    const log = eventsFile(id)
    const kept = (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '' && !line.includes('"kind":"user"'))
    await writeFile(log, `${kept.join('\n')}\n`)
    await rm(join(dir, 'attachments'), { recursive: true })
    const agentState = join(dir, 'fake-agent')
    for (const name of readdirSync(agentState)) {
      const state = readFileSync(join(agentState, name), 'utf8')
      writeFileSyncNow(join(agentState, name), state.replaceAll(`data:image/png;base64,${distinctPng(30).toString('base64')}`, `data:application/pdf;base64,${distinctPdf(30).toString('base64')}`))
    }

    const second = await start(env)
    await second.sessions.load(id)
    expect(attachmentFiles()).toEqual([])
    expect(second.sessions.events(id).find((e) => e.kind === 'user')).toMatchObject({ text: 'look', images: [] })
  })

  it('refuses a mention of a symlink that leaves the session folder', async () => {
    const runtime = await start()
    const outside = await tempDir('mishu-outside-')
    try {
      writeFileSyncNow(join(outside, 'secret.txt'), 'outside')
      symlinkSync(join(outside, 'secret.txt'), join(project, 'leak.txt'))
      const { id } = await sessionIn(runtime)
      await expect(runtime.sessions.prompt(id, '@leak.txt', '@leak.txt', undefined, { ...NO_ATTACHMENTS, mentions: ['leak.txt'] })).rejects.toMatchObject({
        code: 'bad-request',
        message: 'leak.txt resolves outside the session folder',
      })
    } finally {
      await removeDir(outside)
    }
  })

  it('keeps a referenced PDF through the sweep and removes it with the last session that used it', async () => {
    const runtime = await start()
    const pdf = attachments(runtime).put(distinctPdf(5), 'application/pdf')
    const stray = attachments(runtime).put(distinctPdf(6), 'application/pdf')
    const { id } = await sessionIn(runtime)
    await (await runtime.sessions.prompt(id, 'read it', 'read it', undefined, { ...NO_ATTACHMENTS, files: [{ id: pdf.id, name: 'paper.pdf' }] })).done
    const old = new Date(Date.now() - 2 * 3_600_000)
    for (const file of [pdf, stray]) utimesSync(join(dir, 'attachments', `${file.id}.pdf`), old, old)

    expect(runtime.sessions.sweepAttachments()).toBe(1)
    expect(attachmentFiles()).toEqual([`${pdf.id}.pdf`])
    await runtime.sessions.delete(id)
    expect(attachmentFiles()).toEqual([])
  })

  it('keeps the file chip and mention through a reload and leaves no path in the log but the mention', async () => {
    const first = await start()
    const pdf = attachments(first).put(distinctPdf(7), 'application/pdf')
    const { id } = await sessionIn(first)
    await (await first.sessions.prompt(id, 'read @README.md', 'read @README.md', undefined, { ...NO_ATTACHMENTS, files: [{ id: pdf.id, name: 'paper.pdf' }], mentions: ['README.md'] })).done
    const before = first.sessions.events(id)
    await stop(first)

    const second = await start()
    await second.sessions.load(id)
    expect(second.sessions.events(id)).toEqual(before)
    expect(await readFile(eventsFile(id), 'utf8')).not.toContain(dir)
  })
})
