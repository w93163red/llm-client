import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentModelResponse, AgentsResponse, SessionsResponse, SessionView, SetConfigResponse, SlotResponse } from '@mishu/protocol'
import type { PermissionOptionKind } from '@mishu/protocol'
import { builtins } from '../src/builtins.ts'
import { resolveConfig } from '../src/index.ts'
import type { MishuServer } from '../src/index.ts'
import { distinctPdf, distinctPng } from '../../../plugins/acp-runtime/test/helpers.ts'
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
    expect(agents.map((a) => a.id)).toEqual(['claude', 'codex', 'opencode', 'dsh', 'pi', 'fake'])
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
    const reply = SetConfigResponse.parse((await api(server, 'POST', `/api/sessions/${id}/config`, { configId: 'model', value: 'fake-smart' })).json)
    expect(reply.options.map((o) => [o.id, o.category, o.currentValue])).toEqual([
      ['model', 'model', 'fake-smart'],
      ['thinking_level', 'thought_level', 'medium'],
      ['fast', 'model_config', false],
    ])
    const sessions = SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions
    expect(sessions[0]?.config).toEqual({ model: 'fake-smart' })
    expect(sessions[0]?.configOptions).toEqual(reply.options)
  })

  it('sets a boolean option and answers 400 for a setting the agent does not have', async () => {
    const id = await createSession()
    await api(server, 'POST', `/api/sessions/${id}/config`, { configId: 'model', value: 'fake-smart' })
    const reply = SetConfigResponse.parse((await api(server, 'POST', `/api/sessions/${id}/config`, { configId: 'fast', value: true })).json)
    expect(reply.options.find((o) => o.id === 'fast')?.currentValue).toBe(true)
    expect(await api(server, 'POST', `/api/sessions/${id}/config`, { configId: 'nope', value: 'x' })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: 'the agent has no setting nope' } },
    })
    expect(await api(server, 'POST', `/api/sessions/${id}/config`, { configId: 'thinking_level', value: 'extreme' })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: 'Effort does not offer extreme' } },
    })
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
    const raw = await fetch(`${server.url}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' })
    expect(raw.status).toBe(400)
    expect(await raw.json()).toEqual({ error: { code: 'bad-request', message: 'request body is not valid JSON' } })
  })

  it('queues a second prompt that asks to be queued while one waits for permission, and answers 404 for a request id the session never made', async () => {
    const id = await createSession()
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'edit notes' })
    await waitFor(async () => (await statusOf(id)) === 'needs-permission', 'needs-permission')

    const queued = await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'again', deliver: 'queue' })
    expect(queued).toMatchObject({ status: 202, json: { ok: true, queued: { text: 'again' } } })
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
          { plugin: 'writing', id: 'pdf', order: 4, payload: { label: 'PDF' } },
          { plugin: 'writing', id: 'latex', order: 5, payload: { label: 'LaTeX' } },
          { plugin: 'writing', id: 'markdown', order: 6, payload: { label: 'Markdown' } },
          { plugin: 'agent-comms', id: 'tasks', order: 10, payload: { label: 'Tasks' } },
          { plugin: 'agent-comms', id: 'messages', order: 11, payload: { label: 'Messages' } },
          { plugin: 'paper-pipeline', id: 'run', order: 30, payload: { label: 'Run', visibleFor: 'team' } },
        ],
      })
      expect(await api(withTabs, 'GET', '/api/slots/rail.entry')).toEqual({ status: 200, json: { slot: 'rail.entry', entries: [{ plugin: 'paper-pipeline', id: 'runs', order: 20, payload: { label: 'Paper runs', icon: 'file-text' } }] } })
      expect(await api(withTabs, 'GET', '/api/slots/nope')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'no slot nope' } } })
    } finally {
      await withTabs.close()
    }
  })
})

describe('resolveConfig', () => {
  it('defaults to 127.0.0.1:4317 and ~/.mishu', () => {
    expect(resolveConfig({}, '/home/ling')).toEqual({ dataDir: '/home/ling/.mishu', host: '127.0.0.1', port: 4317, safeMode: false, loginEnv: false, shell: false, startCrashes: undefined })
  })

  it('takes MISHU_HOST, MISHU_PORT and MISHU_DATA_DIR', () => {
    expect(resolveConfig({ MISHU_HOST: '0.0.0.0', MISHU_PORT: '5000', MISHU_DATA_DIR: '/data' }, '/home/ling')).toEqual({
      dataDir: '/data',
      host: '0.0.0.0',
      port: 5000,
      safeMode: false,
      loginEnv: false,
      shell: false,
    })
  })

  it('takes MISHU_WEB_DIR as the folder of the built web app', () => {
    expect(resolveConfig({ MISHU_WEB_DIR: '/app/web/dist' }, '/home/ling').webDir).toBe('/app/web/dist')
    expect(resolveConfig({}, '/home/ling').webDir).toBeUndefined()
  })

  it('turns the login shell environment on only when MISHU_LOGIN_ENV is 1', () => {
    expect(resolveConfig({ MISHU_LOGIN_ENV: '1' }, '/home/ling').loginEnv).toBe(true)
    expect(resolveConfig({ MISHU_LOGIN_ENV: '0' }, '/home/ling').loginEnv).toBe(false)
    expect(resolveConfig({}, '/home/ling').loginEnv).toBe(false)
  })

  it('rejects a port that is not an integer from 0 to 65535', () => {
    expect(() => resolveConfig({ MISHU_PORT: 'abc' })).toThrow('MISHU_PORT must be an integer from 0 to 65535, got "abc"')
    expect(() => resolveConfig({ MISHU_PORT: '70000' })).toThrow('got "70000"')
  })
})

describe('image attachments', () => {
  const upload = (body: Buffer, type = 'image/png') => fetch(`${server.url}/api/attachments`, { method: 'POST', body, headers: { 'content-type': type } })
  const stored = () => readdirSync(join(dir, 'attachments'))

  it('stores an upload by its sha256 and serves the bytes back with the type and a long cache lifetime', async () => {
    const png = distinctPng(1)
    const response = await upload(png)
    const ref = (await response.json()) as { id: string; mimeType: string; bytes: number }
    expect(response.status).toBe(201)
    expect(ref).toEqual({ id: createHash('sha256').update(png).digest('hex'), mimeType: 'image/png', bytes: png.length })

    const back = await fetch(`${server.url}/api/attachments/${ref.id}`)
    expect(back.status).toBe(200)
    expect(back.headers.get('content-type')).toBe('image/png')
    expect(back.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    expect(Buffer.from(await back.arrayBuffer())).toEqual(png)
  })

  it('refuses an image over its own 4 MiB cap and a body over the 25 MiB upload cap, though a JSON body may not pass 1 MiB', async () => {
    const big = Buffer.concat([distinctPng(), Buffer.alloc(4 * 1024 * 1024)])
    const over = await upload(big)
    expect(over.status).toBe(400)
    expect(await over.json()).toEqual({ error: { code: 'bad-request', message: 'a png is larger than 4194304 bytes' } })
    const hugePdf = await upload(Buffer.concat([distinctPdf(), Buffer.alloc(25 * 1024 * 1024)]), 'application/pdf')
    expect(hugePdf.status).toBe(400)
    expect(await hugePdf.json()).toEqual({ error: { code: 'bad-request', message: 'request body is larger than 26214400 bytes' } })
    const justUnder = Buffer.concat([distinctPng(2), Buffer.alloc(3_900_000)])
    expect((await upload(justUnder)).status).toBe(201)
    expect(await api(server, 'POST', '/api/sessions/nope/prompt', { text: 'x'.repeat(1024 * 1024 + 1) })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: 'request body is larger than 1048576 bytes' } },
    })
  })

  it('refuses a type it does not accept and bytes that are not that type', async () => {
    expect(await (await upload(distinctPng(), 'image/svg+xml')).json()).toEqual({
      error: { code: 'bad-request', message: 'image/svg+xml is not a type Mishu accepts (png, jpeg, gif, webp, pdf)' },
    })
    expect(await (await upload(Buffer.from('not an image'))).json()).toEqual({ error: { code: 'bad-request', message: 'the bytes are not a type Mishu accepts, not image/png' } })
    expect(stored()).toEqual([])
  })

  it('stores a PDF once and serves it inline as application/pdf, again on a second GET', async () => {
    const pdf = distinctPdf(1)
    const first = (await (await upload(pdf, 'application/pdf')).json()) as { id: string; mimeType: string; bytes: number }
    expect(first).toEqual({ id: createHash('sha256').update(pdf).digest('hex'), mimeType: 'application/pdf', bytes: pdf.length })
    const again = await upload(pdf, 'application/pdf')
    expect(again.status).toBe(201)
    expect(stored()).toEqual([`${first.id}.pdf`])
    for (let replay = 0; replay < 2; replay += 1) {
      const back = await fetch(`${server.url}/api/attachments/${first.id}`)
      expect(back.status).toBe(200)
      expect(back.headers.get('content-type')).toBe('application/pdf')
      expect(back.headers.get('content-disposition')).toBe('inline')
      expect(Buffer.from(await back.arrayBuffer())).toEqual(pdf)
    }
  })

  it('refuses a png declared as a PDF, text declared as a PDF and an empty PDF', async () => {
    expect(await (await upload(distinctPng(), 'application/pdf')).json()).toEqual({ error: { code: 'bad-request', message: 'the bytes are image/png, not application/pdf' } })
    expect((await upload(Buffer.from('plain text'), 'application/pdf')).status).toBe(400)
    expect(await (await upload(Buffer.alloc(0), 'application/pdf')).json()).toEqual({ error: { code: 'bad-request', message: 'the file is empty' } })
    expect(stored()).toEqual([])
  })

  it('answers 404 for an attachment that is not stored', async () => {
    expect((await fetch(`${server.url}/api/attachments/${'0'.repeat(64)}`)).status).toBe(404)
  })

  it('takes a prompt of image ids, shows the agent the exact bytes, and logs a reference only', async () => {
    const png = distinctPng(3)
    const ref = (await (await upload(png)).json()) as { id: string }
    const id = await createSession()

    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: '', images: [ref.id] })).toEqual({ status: 202, json: { ok: true } })
    await waitFor(async () => (await statusOf(id)) === 'idle', 'idle')

    const frames = await readFrames(server, `/api/sessions/${id}/events`, (f) => f.some((frame) => frame.event === 'synced'))
    const text = frames.map((frame) => frame.data ?? '').join('\n')
    expect(text).toContain(`saw 1 image: image/png ${String(png.length)} bytes sha256 ${ref.id}`)
    expect(text).not.toContain('base64')
  })

  it('refuses a prompt with neither text nor image, and an unknown image id', async () => {
    const id = await createSession()
    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: ' ', images: [] })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: 'a prompt needs text, an image or a file' } },
    })
    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'x', images: ['0'.repeat(64)] })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: `no stored image ${'0'.repeat(64)}` } },
    })
  })

  it('takes a prompt with a PDF and a mention, logs both on the user event, and refuses a mention that escapes the folder', async () => {
    const pdf = distinctPdf(5)
    const ref = (await (await upload(pdf, 'application/pdf')).json()) as { id: string }
    const folder = join(dir, 'project')
    mkdirSync(folder)
    writeFileSync(join(folder, 'README.md'), '# readme\n')
    const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: folder })
    const id = SessionView.parse(created.json).id

    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'see @README.md', files: [{ id: ref.id, name: 'paper.pdf' }], mentions: ['README.md'] })).toEqual({ status: 202, json: { ok: true } })
    await waitFor(async () => (await statusOf(id)) === 'idle', 'idle')
    const frames = await readFrames(server, `/api/sessions/${id}/events`, (f) => f.some((frame) => frame.event === 'synced'))
    const user = frames.map((frame) => JSON.parse(frame.data ?? 'null') as { kind?: string }).find((event) => event.kind === 'user')
    expect(user).toMatchObject({ text: 'see @README.md', files: [{ id: ref.id, mimeType: 'application/pdf', name: 'paper.pdf' }], mentions: ['README.md'] })
    const said = frames.map((frame) => frame.data ?? '').join('')
    expect(said).toContain(`link paper.pdf ${String(pdf.length)} bytes sha256 ${ref.id}`)
    expect(said).toContain('link README.md 9 bytes')
    expect(said).toContain('first line: # readme')

    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'x', mentions: ['../x'] })).toEqual({
      status: 400,
      json: { error: { code: 'bad-request', message: '../x leaves the session folder' } },
    })
    expect(await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: '', files: [], mentions: [] })).toMatchObject({ status: 400 })
  })

  it('deletes a session with DELETE and removes the image only it used', async () => {
    const ref = (await (await upload(distinctPng(4))).json()) as { id: string }
    const id = await createSession()
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'look', images: [ref.id] })
    await waitFor(async () => (await statusOf(id)) === 'idle', 'idle')
    expect(stored()).toEqual([`${ref.id}.png`])

    expect(await api(server, 'DELETE', `/api/sessions/${id}`)).toEqual({ status: 200, json: { ok: true } })

    expect(stored()).toEqual([])
    expect(await statusOf(id)).toBeUndefined()
    expect(await api(server, 'DELETE', `/api/sessions/${id}`)).toEqual({ status: 404, json: { error: { code: 'not-found', message: `no session ${id}` } } })
  })
})

describe('GET /api/agents/codex/skills', () => {
  it('lists enabled skills before a session exists, using the requested folder or the user home', async () => {
    const cli = join(dir, 'codex')
    writeFileSync(cli, `#!${process.execPath}
import { createInterface } from 'node:readline'
for await (const line of createInterface({ input: process.stdin })) {
  const req = JSON.parse(line)
  if (req.method === 'initialize') console.log(JSON.stringify({ id: req.id, result: {} }))
  if (req.method === 'skills/list') {
    const [cwd] = req.params.cwds
    const skills = [
      { name: 'pstack:poteto-mode', description: cwd, enabled: true },
      { name: 'disabled', description: 'unavailable', enabled: false },
    ]
    console.log(JSON.stringify({ id: req.id, result: { data: [{ cwd, skills }] } }))
  }
}
`, { mode: 0o755 })
    const isolated = await startServer(join(dir, 'isolated'), { env: { PATH: '', HOME: dir, CODEX_PATH: cli } })
    try {
      const path = '/api/agents/codex/skills'
      for (const [query, cwd] of [['', dir], [`?cwd=${encodeURIComponent(join(dir, 'isolated'))}`, join(dir, 'isolated')]] as const) {
        expect(await api(isolated, 'GET', path + query)).toEqual({ status: 200, json: { skills: [{ name: 'pstack:poteto-mode', description: cwd }] } })
      }
      expect((await api(isolated, 'GET', path + '?cwd=relative')).status).toBe(400)
      expect((await api(isolated, 'GET', '/api/sessions')).json).toEqual({ sessions: [] })
    } finally {
      await isolated.close()
    }
  })
})

describe('GET /api/agents/:id/commands', () => {
  it('answers an empty list for an agent that announced nothing, and not-found for an unknown agent', async () => {
    await createSession()
    expect(await api(server, 'GET', '/api/agents/fake/commands')).toEqual({ status: 200, json: { commands: [] } })
    expect(await api(server, 'GET', '/api/agents/nope/commands')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'unknown agent nope' } } })
  })
})

describe('GET /api/agents/:id/model', () => {
  const modelOf = async (agent: string) => AgentModelResponse.parse((await api(server, 'GET', `/api/agents/${agent}/model`)).json).option

  it('answers null before any session of the agent, and not-found for an unknown agent', async () => {
    expect(await api(server, 'GET', '/api/agents/fake/model')).toEqual({ status: 200, json: { option: null } })
    expect(await api(server, 'GET', '/api/agents/nope/model')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'unknown agent nope' } } })
  })

  it('lists the models of the last session, current on the one a new session was started with', async () => {
    await createSession()
    expect(await modelOf('fake')).toMatchObject({ id: 'model', category: 'model', currentValue: 'fake-fast' })

    const started = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', model: 'fake-smart' })

    expect(started.status).toBe(201)
    expect(SessionView.parse(started.json).configOptions?.find((o) => o.id === 'model')?.currentValue).toBe('fake-smart')
    expect(await modelOf('fake')).toMatchObject({ currentValue: 'fake-smart' })
    expect(await modelOf('codex')).toBeNull()
  })

  it('refuses an empty model when a session is created', async () => {
    expect((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', model: '' })).status).toBe(400)
  })
})

describe('commands the agent announced', () => {
  it('serves the last list of the newest session, and follows a refresh', async () => {
    const announcing = await startServer(join(dir, 'announcing'), {
      env: { ...process.env, HOME: join(dir, 'announcing', 'home'), MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_COMMANDS: '1' },
    })
    try {
      const names = async () => ((await api(announcing, 'GET', '/api/agents/fake/commands')).json as { commands: { name: string; hint?: string }[] }).commands.map((c) => (c.hint ? `${c.name}:${c.hint}` : c.name))
      const created = await api(announcing, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
      const id = SessionView.parse(created.json).id
      await waitFor(async () => (await names()).length > 0, 'the commands')
      expect(await names()).toEqual(['review:what to review', 'init', 'compact'])

      await api(announcing, 'POST', `/api/sessions/${id}/prompt`, { text: 'refresh commands' })
      await waitFor(async () => (await names())[0] === 'ship:version', 'the refreshed commands')
      expect(await names()).toEqual(['ship:version', 'status'])
    } finally {
      await announcing.close()
    }
  })
})

describe('the attachment folder an agent may read', () => {
  async function directoriesOf(env: Record<string, string>, name: string): Promise<string> {
    const started = await startServer(join(dir, name), { env: { ...process.env, HOME: join(dir, name, 'home'), MISHU_DEV_FAKE_AGENT: '1', ...env } })
    try {
      const id = SessionView.parse((await api(started, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })).json).id
      await api(started, 'POST', `/api/sessions/${id}/prompt`, { text: 'list directories' })
      const frames = await readFrames(started, `/api/sessions/${id}/events`, (all) => all.some((frame) => frame.data?.includes('"idle"') === true && frame.data.includes('"stopReason"')))
      return frames.map((frame) => frame.data ?? '').join('\n')
    } finally {
      await started.close()
    }
  }

  it('is passed to an agent that advertises additionalDirectories, so it can read an uploaded PDF without asking', async () => {
    const said = await directoriesOf({ MISHU_FAKE_ADDITIONAL_DIRS: '1' }, 'with-dirs')
    expect(said).toContain(`directories: ${join(dir, 'with-dirs', 'attachments')}"`)
  })

  it('is not passed to an agent that does not advertise it', async () => {
    expect(await directoriesOf({}, 'without-dirs')).toContain('directories: "')
  })

  describe('after the server restarted', () => {
    async function directoriesAfterRestart(firstPrompts: string[], name: string): Promise<string> {
      const options = { env: { ...process.env, HOME: join(dir, name, 'home'), MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_ADDITIONAL_DIRS: '1' } }
      const first = await startServer(join(dir, name), options)
      let id = ''
      try {
        id = SessionView.parse((await api(first, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })).json).id
        for (const text of firstPrompts) {
          await api(first, 'POST', `/api/sessions/${id}/prompt`, { text })
          await waitFor(async () => SessionsResponse.parse((await api(first, 'GET', '/api/sessions')).json).sessions.find((session) => session.id === id)?.status === 'idle', 'idle')
        }
      } finally {
        await first.close()
      }
      const second = await startServer(join(dir, name), options)
      try {
        await api(second, 'POST', `/api/sessions/${id}/prompt`, { text: 'list directories' })
        const frames = await readFrames(second, `/api/sessions/${id}/events`, (all) => all.some((frame) => frame.data?.includes('"kind":"assistant"') === true && frame.data.includes('directories: ')))
        return frames.map((frame) => frame.data ?? '').join('\n')
      } finally {
        await second.close()
      }
    }

    it('is passed again when a session that was never prompted gets a new agent session', async () => {
      expect(await directoriesAfterRestart([], 'renewed')).toContain(`directories: ${join(dir, 'renewed', 'attachments')}"`)
    })

    it('is passed again when a session that was prompted is loaded', async () => {
      expect(await directoriesAfterRestart(['hello'], 'loaded')).toContain(`directories: ${join(dir, 'loaded', 'attachments')}"`)
    })
  })
})
