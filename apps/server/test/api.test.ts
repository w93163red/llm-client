import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentsResponse, SessionsResponse, SessionView, SlotResponse } from '@mishu/protocol'
import type { PermissionOptionKind } from '@mishu/protocol'
import { builtins } from '../src/builtins.ts'
import { resolveConfig } from '../src/index.ts'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let server: MishuServer
beforeEach(async () => {
  dir = await tempDir()
  server = await startServer(dir)
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

async function createSession(title?: string): Promise<string> {
  const { status, json } = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', ...(title ? { title } : {}) })
  expect(status).toBe(201)
  return SessionView.parse(json).id
}

const statusOf = async (id: string) => {
  const { json } = await api(server, 'GET', '/api/sessions')
  return SessionsResponse.parse(json).sessions.find((s) => s.id === id)?.status
}

describe('GET /api/agents', () => {
  it('lists the registry with install status, the fake agent included in dev', async () => {
    const { status, json } = await api(server, 'GET', '/api/agents')
    const agents = AgentsResponse.parse(json).agents

    expect(status).toBe(200)
    expect(agents.map((a) => a.id)).toEqual(['claude', 'codex', 'opencode', 'dsh', 'fake'])
    expect(agents.find((a) => a.id === 'fake')).toMatchObject({ installed: true })
  })

  it('shows the capabilities an adapter reported once a session has started it', async () => {
    await createSession()
    const { json } = await api(server, 'GET', '/api/agents')
    expect(AgentsResponse.parse(json).agents.find((a) => a.id === 'fake')?.capabilities).toMatchObject({ loadSession: true })
  })
})

describe('POST /api/agents/:id/install', () => {
  it('refuses an agent Mishu does not install, and an unknown one', async () => {
    expect((await api(server, 'POST', '/api/agents/opencode/install')).status).toBe(409)
    expect((await api(server, 'POST', '/api/agents/nope/install')).status).toBe(404)
  })

  it('starts the install, shows it installing, then reports npm failing as the agent error and refuses a session', async () => {
    const packaged = await startServer(join(dir, 'packaged'), {
      env: { PATH: '', MISHU_AGENTS_DIR: join(dir, 'agents'), MISHU_CACHE_DIR: join(dir, 'cache'), MISHU_NPM_CLI: join(dir, 'no-such-npm.js'), MISHU_EXTRA_PATH_DIRS: '' },
    })
    try {
      const started = AgentsResponse.parse((await api(packaged, 'POST', '/api/agents/claude/install')).json).agents
      expect(started.find((a) => a.id === 'claude')?.install?.state).toBe('installing')

      let failure = ''
      await waitFor(async () => {
        const claude = AgentsResponse.parse((await api(packaged, 'GET', '/api/agents')).json).agents.find((a) => a.id === 'claude')
        if (claude?.install?.state === 'failed') failure = claude.install.error
        return failure !== ''
      }, 'the install to fail')
      expect(failure).toContain('no-such-npm.js')

      const refused = await api(packaged, 'POST', '/api/sessions', { agent: 'claude', cwd: '/work' })
      expect(refused).toMatchObject({ status: 502, json: { error: { message: 'claude is not installed yet; install it from the agent list first' } } })
    } finally {
      await packaged.close()
    }
  }, 20_000)
})

describe('sessions', () => {
  it('creates, lists and prompts a session, and reports the live status', async () => {
    const id = await createSession('Chat')

    const prompt = await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong' })
    expect(prompt).toEqual({ status: 202, json: { ok: true } })
    await waitFor(async () => (await statusOf(id)) === 'idle', 'idle')

    const listed = SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions
    expect(listed).toMatchObject([{ id, title: 'Chat', agent: 'fake', cwd: '/work', status: 'idle', unseen: true }])
  })

  it('marks a finished session unseen until POST /seen', async () => {
    const id = await createSession()
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong' })
    const frames = await readFrames(server, `/api/sessions/${id}/events`, (f) => f.some((x) => x.data?.includes('"idle"') === true))
    expect(frames.length).toBeGreaterThan(0)

    const unseen = async () => SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions[0]?.unseen
    expect(await unseen()).toBe(true)
    expect(await api(server, 'POST', `/api/sessions/${id}/seen`)).toEqual({ status: 200, json: { ok: true } })
    expect(await unseen()).toBe(false)
  })

  it('answers a permission request by kind and cancels a slow turn', async () => {
    const id = await createSession()
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'edit notes' })
    await waitFor(async () => (await statusOf(id)) === 'needs-permission', 'needs-permission')
    const frames = await readFrames(server, `/api/sessions/${id}/events`, (f) => f.some((x) => x.event === 'synced'))
    const request = frames.flatMap((f) => (f.data ? [JSON.parse(f.data) as { kind: string; requestId: string }] : [])).find((e) => e.kind === 'permission.request')
    if (!request) throw new Error('no permission.request in the stream')

    const kind: PermissionOptionKind = 'allow_once'
    expect(await api(server, 'POST', `/api/sessions/${id}/permission`, { requestId: request.requestId, kind })).toEqual({ status: 200, json: { ok: true } })
    await waitFor(async () => (await statusOf(id)) === 'idle', 'idle')
    const after = await readFrames(server, `/api/sessions/${id}/events`, (f) => f.some((x) => x.event === 'synced'))
    const resolved = after.flatMap((f) => (f.data ? [JSON.parse(f.data) as { kind: string; outcome?: unknown; ok?: boolean }] : []))
    expect(resolved.filter((e) => e.kind === 'permission.resolved').map((e) => e.outcome)).toEqual([{ outcome: 'selected', kind: 'allow_once' }])
    expect(resolved.filter((e) => e.kind === 'tool.end').map((e) => e.ok)).toEqual([true])

    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'slow' })
    expect(await api(server, 'POST', `/api/sessions/${id}/cancel`)).toEqual({ status: 200, json: { ok: true } })
    await waitFor(async () => (await statusOf(id)) === 'idle', 'idle after cancel')
  })

  it('sets a config option', async () => {
    const id = await createSession()
    expect(await api(server, 'POST', `/api/sessions/${id}/config`, { configId: 'model', value: 'fake-smart' })).toEqual({ status: 200, json: { ok: true } })
    const sessions = SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions
    expect(sessions[0]?.config).toEqual({ model: 'fake-smart' })
  })
})

describe('errors', () => {
  it('answers 404 for an unknown session and route', async () => {
    expect(await api(server, 'POST', '/api/sessions/nope/prompt', { text: 'hi' })).toEqual({
      status: 404,
      json: { error: { code: 'not-found', message: 'no session nope' } },
    })
    expect(await api(server, 'GET', '/api/sessions/nope/events')).toEqual({
      status: 404,
      json: { error: { code: 'not-found', message: 'no session nope' } },
    })
    expect(await api(server, 'GET', '/api/elsewhere')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'no route /api/elsewhere' } } })
  })

  it('answers 400 with the failing field for a bad body', async () => {
    expect(await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: 'relative' })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: 'cwd: must be an absolute path' } },
    })
    expect(await api(server, 'POST', '/api/sessions', { agent: 'nobody', cwd: '/work' })).toMatchObject({ status: 400 })
    const raw = await fetch(`${server.url}/api/sessions`, { method: 'POST', body: '{nope' })
    expect(raw.status).toBe(400)
    expect(await raw.json()).toEqual({ error: { code: 'bad-request', message: 'request body is not valid JSON' } })
  })

  it('answers 409 for a second prompt while one runs, and 400 for a kind the request did not offer', async () => {
    const id = await createSession()
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'edit notes' })
    await waitFor(async () => (await statusOf(id)) === 'needs-permission', 'needs-permission')

    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'again' })).toEqual({
      status: 409,
      json: { error: { code: 'conflict', message: 'session is needs-permission; "prompt" is not allowed' } },
    })
    expect((await api(server, 'POST', `/api/sessions/${id}/permission`, { requestId: 'nope', kind: 'allow_once' })).status).toBe(404)
    await api(server, 'POST', `/api/sessions/${id}/cancel`)
  })

  it('answers 502 when the agent is not installed', async () => {
    const closed = await startServer(await tempDir(), { env: { PATH: '/nonexistent' } })
    try {
      expect(await api(closed, 'POST', '/api/sessions', { agent: 'dsh', cwd: '/work' })).toEqual({
        status: 502,
        json: { error: { code: 'agent-unavailable', message: 'dsh is not installed' } },
      })
    } finally {
      await closed.close()
    }
  })
})

describe('GET /api/slots/:slot', () => {
  it('returns what plugins contributed to the slot, in order', async () => {
    const withTabs = await startServer(await tempDir(), {
      builtins: {
        ...builtins({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } }),
        review: {
          apply(ctx) {
            ctx.contribute('panel.tab', { id: 'review', order: 2, payload: { label: 'Review' } })
            ctx.contribute('panel.tab', { id: 'files', order: 1, payload: { label: 'Files', widthRem: 28 } })
          },
        },
      },
    })
    try {
      const { status, json } = await api(withTabs, 'GET', '/api/slots/panel.tab')
      expect(status).toBe(200)
      expect(SlotResponse.parse(json)).toEqual({
        slot: 'panel.tab',
        entries: [
          { plugin: 'review', id: 'files', order: 1, payload: { label: 'Files', widthRem: 28 } },
          { plugin: 'review', id: 'review', order: 2, payload: { label: 'Review' } },
          { plugin: 'agent-comms', id: 'tasks', order: 10, payload: { label: 'Tasks' } },
          { plugin: 'agent-comms', id: 'messages', order: 11, payload: { label: 'Messages' } },
        ],
      })
      expect(await api(withTabs, 'GET', '/api/slots/rail.entry')).toEqual({ status: 200, json: { slot: 'rail.entry', entries: [] } })
      expect(await api(withTabs, 'GET', '/api/slots/nope')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'no slot nope' } } })
    } finally {
      await withTabs.close()
    }
  })
})

describe('resolveConfig', () => {
  it('defaults to 127.0.0.1:4317 and ~/.mishu', () => {
    expect(resolveConfig({}, '/home/ling')).toEqual({ dataDir: '/home/ling/.mishu', host: '127.0.0.1', port: 4317 })
  })

  it('takes MISHU_HOST, MISHU_PORT and MISHU_DATA_DIR', () => {
    expect(resolveConfig({ MISHU_HOST: '0.0.0.0', MISHU_PORT: '5000', MISHU_DATA_DIR: '/data' }, '/home/ling')).toEqual({
      dataDir: '/data',
      host: '0.0.0.0',
      port: 5000,
    })
  })

  it('takes MISHU_WEB_DIR as the folder of the built web app', () => {
    expect(resolveConfig({ MISHU_WEB_DIR: '/app/web/dist' }, '/home/ling').webDir).toBe('/app/web/dist')
    expect(resolveConfig({}, '/home/ling').webDir).toBeUndefined()
  })

  it('rejects a port that is not an integer from 0 to 65535', () => {
    expect(() => resolveConfig({ MISHU_PORT: 'abc' })).toThrow('MISHU_PORT must be an integer from 0 to 65535, got "abc"')
    expect(() => resolveConfig({ MISHU_PORT: '70000' })).toThrow('got "70000"')
  })
})
