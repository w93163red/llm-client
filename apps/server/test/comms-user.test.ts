import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { hashPassword } from '../src/auth/password.ts'
import type { MishuServer } from '../src/index.ts'
import { cookieOf, formBody, hostOf, raw } from './auth-helpers.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

const PASSWORD = 'correct horse battery'
let hash = ''
let dir = ''
let server: MishuServer | undefined

beforeAll(async () => {
  hash = await hashPassword(PASSWORD)
})
beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  await server?.close()
  server = undefined
  await removeDir(dir)
})

async function launch(options: Parameters<typeof startServer>[1] = {}): Promise<MishuServer> {
  server = await startServer(dir, options)
  return server
}

async function newSession(running: MishuServer, title: string, parent?: string): Promise<string> {
  if (parent === undefined) {
    const created = await api(running, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title })
    return (created.json as { id: string }).id
  }
  const asked = await api(running, 'POST', `/api/comms/sessions/${parent}/assign`, { agent: 'fake', prompt: title })
  return (asked.json as { session: { id: string } }).session.id
}

const messagesOf = async (running: MishuServer, session: string) =>
  ((await api(running, 'GET', `/api/comms/messages?session=${session}`)).json as { messages: { id: string; state: string; origin?: string; text: string }[] }).messages

describe('POST /api/comms/sessions/:id/assign', () => {
  it('starts a child of the session and answers 201 with it, then delivers its answer to the session', async () => {
    const running = await launch()
    const lead = await newSession(running, 'lead')

    const asked = await api(running, 'POST', `/api/comms/sessions/${lead}/assign`, { agent: 'fake', prompt: '  pong  ' })

    expect(asked.status).toBe(201)
    expect(asked.json).toMatchObject({ session: { agent: 'fake', parent: lead, title: 'Assignment: pong', delegation: { via: 'assign', prompt: 'pong' } } })
    await waitFor(async () => (await messagesOf(running, lead)).some((m) => m.state === 'delivered'), 'the answer to reach the session')
    expect(await messagesOf(running, lead)).toMatchObject([{ text: 'pong' }])
    const teams = await api(running, 'GET', '/api/comms/teams')
    expect(teams.json).toMatchObject({ teams: [{ id: lead, children: [{ via: 'assign', prompt: 'pong' }] }] })
  })

  it('answers 409 at depth 2 and starts no session', async () => {
    const running = await launch()
    const lead = await newSession(running, 'lead')
    const child = await newSession(running, 'one', lead)
    const grandchild = await newSession(running, 'two', child)
    const before = ((await api(running, 'GET', '/api/sessions')).json as { sessions: unknown[] }).sessions.length

    const refused = await api(running, 'POST', `/api/comms/sessions/${grandchild}/assign`, { agent: 'fake', prompt: 'three' })

    expect(refused).toEqual({ status: 409, json: { error: { code: 'conflict', message: 'refused: this session is at depth 2 and the cap is 2, so it cannot start another session' } } })
    expect(((await api(running, 'GET', '/api/sessions')).json as { sessions: unknown[] }).sessions).toHaveLength(before)
  })

  it('answers 404 for an unknown session, 400 for an unknown agent, an empty prompt and a relative folder', async () => {
    const running = await launch()
    const lead = await newSession(running, 'lead')

    expect((await api(running, 'POST', '/api/comms/sessions/nobody/assign', { agent: 'fake', prompt: 'x' })).status).toBe(404)
    expect((await api(running, 'POST', `/api/comms/sessions/${lead}/assign`, { agent: 'nope', prompt: 'x' })).status).toBe(400)
    expect((await api(running, 'POST', `/api/comms/sessions/${lead}/assign`, { agent: 'fake', prompt: '   ' })).status).toBe(400)
    expect((await api(running, 'POST', `/api/comms/sessions/${lead}/assign`, { agent: 'fake', prompt: 'x', cwd: 'relative' })).status).toBe(400)
  })
})

describe('POST /api/comms/sessions/:id/messages', () => {
  it('queues the message for a child, answers 202 with it, and delivers it as the user own text', async () => {
    const running = await launch()
    const lead = await newSession(running, 'lead')
    const child = await newSession(running, 'slow', lead)

    const sent = await api(running, 'POST', `/api/comms/sessions/${lead}/messages`, { to: child, message: 'and then stop' })

    expect(sent.status).toBe(202)
    expect(sent.json).toMatchObject({ message: { from: lead, to: child, kind: 'message', origin: 'user', text: 'and then stop' } })
    await waitFor(async () => (await messagesOf(running, child)).filter((m) => m.origin === 'user').every((m) => m.state === 'delivered'), 'the message to be delivered')
  })

  it('answers 403 for a session outside the caller and its children, and queues nothing', async () => {
    const running = await launch()
    const lead = await newSession(running, 'lead')
    const stranger = await newSession(running, 'stranger')

    const refused = await api(running, 'POST', `/api/comms/sessions/${lead}/messages`, { to: stranger, message: 'hi' })

    expect(refused).toEqual({
      status: 403,
      json: { error: { code: 'forbidden', message: `not allowed: session ${lead} may message only its caller and its own children (see list_agents)` } },
    })
    expect(await messagesOf(running, lead)).toEqual([])
  })

  it('answers 404 for an unknown session or receiver and 400 for itself and an empty message', async () => {
    const running = await launch()
    const lead = await newSession(running, 'lead')

    expect((await api(running, 'POST', '/api/comms/sessions/nobody/messages', { to: lead, message: 'x' })).status).toBe(404)
    expect((await api(running, 'POST', `/api/comms/sessions/${lead}/messages`, { to: 'nobody', message: 'x' })).status).toBe(404)
    expect((await api(running, 'POST', `/api/comms/sessions/${lead}/messages`, { to: lead, message: 'x' })).status).toBe(400)
    expect((await api(running, 'POST', `/api/comms/sessions/${lead}/messages`, { to: lead, message: ' ' })).status).toBe(400)
  })
})

describe('POST /api/sessions/:id/rename', () => {
  it('renames the session, keeps the name when the first prompt would have titled it, and answers 404 and 400', async () => {
    const running = await launch()
    const created = await api(running, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
    const id = (created.json as { id: string }).id

    expect(await api(running, 'POST', `/api/sessions/${id}/rename`, { title: '  Release notes  ' })).toEqual({ status: 200, json: { ok: true } })
    await api(running, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong' })

    await waitFor(async () => ((await api(running, 'GET', '/api/sessions')).json as { sessions: { status: string }[] }).sessions[0]?.status === 'idle', 'the turn to end')
    expect(((await api(running, 'GET', '/api/sessions')).json as { sessions: { title: string }[] }).sessions[0]?.title).toBe('Release notes')
    expect((await api(running, 'POST', '/api/sessions/nobody/rename', { title: 'x' })).status).toBe(404)
    expect((await api(running, 'POST', `/api/sessions/${id}/rename`, { title: '   ' })).status).toBe(400)
  })
})

describe('closing the server', () => {
  it('stops agent comms before the sessions, so a child cut off by the shutdown queues no result until the next start, and then exactly one', async () => {
    const first = await launch()
    const lead = await newSession(first, 'lead')
    const child = await newSession(first, 'slow', lead)

    await first.close()
    server = undefined

    expect(await readFile(join(dir, 'comms', 'messages.jsonl'), 'utf8').catch(() => 'no log')).toBe('no log')
    const second = await launch()
    await waitFor(async () => (await messagesOf(second, lead)).length > 0, 'the result to be queued after the restart')
    expect(await messagesOf(second, lead)).toMatchObject([{ from: child, to: lead, kind: 'result' }])
  })
})

describe('the new routes behind the guards', () => {
  const guarded: readonly [string, (id: string, other: string) => { path: string; body: unknown }][] = [
    ['assign', (id) => ({ path: `/api/comms/sessions/${id}/assign`, body: { agent: 'fake', prompt: 'x' } })],
    ['messages', (id, other) => ({ path: `/api/comms/sessions/${id}/messages`, body: { to: other, message: 'x' } })],
    ['rename', (id) => ({ path: `/api/sessions/${id}/rename`, body: { title: 'x' } })],
  ]

  it.each(guarded)('%s refuses a foreign Origin without a password, and a body that is not JSON', async (_name, route) => {
    const running = await launch()
    const id = await newSession(running, 'lead')
    const other = await newSession(running, 'pong', id)
    const { path, body } = route(id, other)
    const host = hostOf(running)

    const hostile = await raw(running, path, { method: 'POST', headers: { host, origin: 'http://evil.example', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const plain = await raw(running, path, { method: 'POST', headers: { host, 'content-type': 'text/plain' }, body: JSON.stringify(body) })

    expect(hostile.status).toBe(403)
    expect(hostile.body).toContain('does not match Host')
    expect(plain.status).toBe(400)
    expect(((await api(running, 'GET', '/api/sessions')).json as { sessions: unknown[] }).sessions).toHaveLength(2)
    expect((await messagesOf(running, id)).filter((m) => m.text === 'x')).toEqual([])
    expect(((await api(running, 'GET', '/api/sessions')).json as { sessions: { id: string; title: string }[] }).sessions.find((s) => s.id === id)?.title).toBe('lead')
  })

  it.each(guarded)('%s answers 401 without a session cookie and works with one, on a server with a password', async (_name, route) => {
    const running = await launch({ auth: { passwordHash: hash } })
    const host = hostOf(running)
    const form = formBody({ password: PASSWORD })
    const cookie = cookieOf(await raw(running, '/login', { method: 'POST', headers: { host, ...form.headers }, body: form.body }))
    const made = await raw(running, '/api/sessions', { method: 'POST', headers: { host, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', cwd: '/work', title: 'lead' }) })
    const id = (JSON.parse(made.body) as { id: string }).id
    const child = await raw(running, `/api/comms/sessions/${id}/assign`, { method: 'POST', headers: { host, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', prompt: 'pong' }) })
    const { path, body } = route(id, (JSON.parse(child.body) as { session: { id: string } }).session.id)
    const send = (headers: Record<string, string>) => raw(running, path, { method: 'POST', headers: { host, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

    const anonymous = await send({})
    const signedIn = await send({ cookie })
    const hostile = await send({ cookie, origin: 'http://evil.example' })

    expect(anonymous.status).toBe(401)
    expect(signedIn.status).toBeLessThan(300)
    expect(hostile.status).toBe(403)
  })
})
