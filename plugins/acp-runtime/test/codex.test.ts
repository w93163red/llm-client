import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import { appServerTimeoutMs } from '../src/codex-app-server.ts'
import { boot, removeDir, tempDir, waitFor } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

let dir = ''
let work = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-codex-data-')
  work = await tempDir('mishu-codex-work-')
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
  await removeDir(work)
})

async function start(env: NodeJS.ProcessEnv = {}): Promise<Runtime> {
  const runtime = await boot(dir, { MISHU_DEV_FAKE_CODEX: '1', ...env })
  running.push(runtime)
  return runtime
}

async function stop(runtime: Runtime): Promise<void> {
  running.splice(running.indexOf(runtime), 1)
  await runtime.sessions.close()
  await runtime.host.dispose()
}

function strictModeOf(runtime: Runtime): string {
  const strict = runtime.agents.get('codex')?.strictMode
  if (strict?.via !== 'session-mode') throw new Error('codex has no session-mode strict mode')
  return strict.modeId
}

function permissionRequest(events: readonly TranscriptEvent[]) {
  const request = events.find((e) => e.kind === 'permission.request')
  if (request?.kind !== 'permission.request') throw new Error('no permission.request yet')
  return request
}

const notes = () => readFile(join(work, 'notes.txt'), 'utf8')

describe('Codex profile of the fake agent', () => {
  it('isolates context windows across simultaneous sessions and restores the requested window after restart', async () => {
    const base = { model_context_window: 272000, model_reasoning_effort: 'high' }
    const env = { CODEX_CONFIG: JSON.stringify(base) }
    const runtime = await start(env)
    const [wide, ordinary] = await Promise.all([
      runtime.sessions.create({ agent: 'codex', cwd: work, codexContextWindow: 500000 }),
      runtime.sessions.create({ agent: 'codex', cwd: work }),
    ])
    async function checkConfig({ sessions }: Runtime, id: string, size: number) {
      await (await sessions.prompt(id, 'run-shell printenv CODEX_CONFIG')).done
      const result = sessions.events(id).findLast((event) => event.kind === 'tool.end')
      expect(JSON.parse(result?.output ?? 'null')).toEqual({ ...base, model_context_window: size })
    }
    await Promise.all([checkConfig(runtime, wide.id, 500000), checkConfig(runtime, ordinary.id, 272000)])
    await stop(runtime)
    const reopened = await start(env)
    await checkConfig(reopened, wide.id, 500000)
  })

  it('registers the fake agent under the codex id with the codex profile', async () => {
    const runtime = await start()
    const entry = runtime.agents.get('codex')
    if (!entry) throw new Error('no codex entry')

    expect(entry.env).toMatchObject({ MISHU_FAKE_PROFILE: 'codex' })
    expect(entry.strictMode).toEqual({ via: 'session-mode', modeId: 'read-only' })
  })

  it('edits without asking in the default mode', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    await (await runtime.sessions.prompt(id, 'edit notes')).done

    const events = runtime.sessions.events(id)
    expect(events.filter((e) => e.kind === 'permission.request')).toEqual([])
    expect(events.filter((e) => e.kind === 'tool.end')).toMatchObject([{ ok: true }])
    expect(await notes()).toBe('hello world\n')
  })

  it('asks in the strict mode, and Allow once writes the file', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work, agentMode: strictModeOf(runtime) })

    const turn = await runtime.sessions.prompt(id, 'edit notes')
    await waitFor(() => runtime.sessions.get(id)?.status === 'needs-permission', 'needs-permission')
    runtime.sessions.answerPermission(id, permissionRequest(runtime.sessions.events(id)).requestId, 'allow_once')
    const result = await turn.done

    expect(result).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    expect(runtime.sessions.events(id).filter((e) => e.kind === 'tool.end')).toMatchObject([{ ok: true }])
    expect(await notes()).toBe('hello world\n')
  })

  it('closes the tool Codex leaves in_progress after a reject, and ends the turn cancelled', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work, agentMode: strictModeOf(runtime) })

    const turn = await runtime.sessions.prompt(id, 'edit notes')
    await waitFor(() => runtime.sessions.get(id)?.status === 'needs-permission', 'needs-permission')
    runtime.sessions.answerPermission(id, permissionRequest(runtime.sessions.events(id)).requestId, 'reject_once')
    const result = await turn.done

    expect(result).toEqual({ kind: 'stopped', stopReason: 'cancelled' })
    const events = runtime.sessions.events(id)
    expect(events.filter((e) => e.kind === 'tool.update')).toEqual([])
    expect(events.filter((e) => e.kind === 'tool.end')).toMatchObject([{ ok: false }])
    expect(events.at(-1)).toMatchObject({ kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } })
    await expect(notes()).rejects.toThrow(/ENOENT/)
  })

  it('shows a Codex systemError turn as an error event', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    await (await runtime.sessions.prompt(id, 'syserr')).done

    expect(runtime.sessions.events(id).filter((e) => e.kind === 'error')).toMatchObject([{ message: 'rate limit reached', source: 'agent' }])
  })

  it('shows a Codex tokens-per-minute failure once, with the transport warning as a notice and a way to pick another model', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'codex', cwd: work })

    await (await runtime.sessions.prompt(id, 'ratelimit')).done

    const reported =
      'rate limit exceeded: Request too large for gpt-6.1-sol in organization org-PLACEHOLDER on tokens per min (TPM): Limit 10000, Requested 18451. The input or output tokens must be reduced in order to run successfully.'
    const events = runtime.sessions.events(id)
    expect(events.filter((e) => e.kind === 'error')).toMatchObject([
      {
        message: reported,
        source: 'agent',
        messageId: 'message-1',
        notices: ['Falling back from WebSockets to HTTPS transport.'],
        retry: { action: 'pick-model' },
      },
    ])
    expect(events.filter((e) => e.kind === 'assistant')).toMatchObject([
      { messageId: 'message-1', text: `Warning: Falling back from WebSockets to HTTPS transport. ${reported}\n\n${reported}\n\n` },
    ])
    expect(events.at(-1)).toMatchObject({ kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
  })
})

describe('Codex across a restart', () => {
  it('re-applies the model and the strict mode after session/load', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'codex', cwd: work, agentMode: strictModeOf(first) })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)

    const second = await start()
    await (await second.sessions.prompt(id, 'which model')).done
    const edit = await second.sessions.prompt(id, 'edit notes')
    await waitFor(() => second.sessions.get(id)?.status === 'needs-permission', 'needs-permission after load')
    second.sessions.answerPermission(id, permissionRequest(second.sessions.events(id)).requestId, 'reject_once')
    await edit.done

    const texts = second.sessions.events(id).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))
    expect(texts).toEqual(['pong', 'model: fake-smart'])
  })

  it('starts a fresh agent session for one that was never prompted, because Codex has no rollout to load', async () => {
    const first = await start()
    const { id, agentSessionId } = await first.sessions.create({ agent: 'codex', cwd: work })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await stop(first)

    const second = await start()
    await (await second.sessions.prompt(id, 'which model')).done

    expect(second.sessions.get(id)?.agentSessionId).not.toBe(agentSessionId)
    expect(second.sessions.get(id)?.gone).toBe(false)
    expect(second.sessions.events(id).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))).toEqual(['model: fake-smart'])
  })

  it('sends a setting chosen right after the restart to the renewed agent session', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'codex', cwd: work })
    await stop(first)

    const second = await start()
    await second.sessions.setConfig(id, 'model', 'fake-smart')
    await (await second.sessions.prompt(id, 'which model')).done

    expect(second.sessions.events(id).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))).toEqual(['model: fake-smart'])
  })

  it('opens the session and reports the setting when a stored model is no longer offered', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'codex', cwd: work })
    await first.sessions.setConfig(id, 'model', 'fake-smart')
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    const file = join(dir, 'sessions', `${id}.json`)
    await writeFile(file, (await readFile(file, 'utf8')).replace('fake-smart', 'retired-model'))

    const second = await start()
    await second.sessions.load(id)

    expect(second.sessions.get(id)?.status).toBe('idle')
    expect(second.sessions.events(id).filter((e) => e.kind === 'error')).toMatchObject([
      { message: 'could not restore the model setting retired-model: the agent does not offer that value' },
    ])
  })

  it('applies the remaining stored settings when one of them is rejected', async () => {
    const first = await start()
    const { id } = await first.sessions.create({ agent: 'codex', cwd: work })
    await (await first.sessions.prompt(id, 'pong')).done
    await stop(first)
    const file = join(dir, 'sessions', `${id}.json`)
    const stored: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (typeof stored !== 'object' || stored === null) throw new Error('the stored session is not an object')
    await writeFile(file, JSON.stringify({ ...stored, config: { retired: 'x', model: 'fake-smart' } }))

    const second = await start()
    await (await second.sessions.prompt(id, 'which model')).done

    expect(second.sessions.events(id).filter((e) => e.kind === 'error')).toMatchObject([
      { message: 'could not restore the retired setting x: the agent has no such setting' },
    ])
    expect(second.sessions.events(id).flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))).toEqual(['pong', 'model: fake-smart'])
  })
})

describe('the wait for the Codex app server', () => {
  it('allows two minutes when bunx may still have to download the adapter, and ten seconds when a Codex command or an installed adapter answers', () => {
    expect(appServerTimeoutMs(undefined, 'bunx')).toBe(120_000)
    expect(appServerTimeoutMs('/usr/local/bin/codex', 'bunx')).toBe(10_000)
    expect(appServerTimeoutMs(undefined, '/opt/node/bin/node')).toBe(10_000)
  })
})
