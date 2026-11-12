import { spawnSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionView, TerminalInfo, TerminalServerControl, TerminalsResponse, TerminalTicketResponse } from '@mishu/protocol'
import { WebSocket } from 'ws'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let cwd = ''
let server: MishuServer
const opened: WebSocket[] = []

beforeEach(async () => {
  dir = await tempDir()
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'mishu-terminal-cwd-')))
  server = await startServer(dir, { env: { PATH: process.env['PATH'], MISHU_DEV_FAKE_AGENT: '1', MISHU_TERMINAL_SHELL: '/bin/sh' } })
})
afterEach(async () => {
  for (const ws of opened.splice(0)) ws.terminate()
  await server.close()
  await removeDir(dir)
  await rm(cwd, { recursive: true, force: true })
})

const until = (check: () => boolean, what: string) => waitFor(() => Promise.resolve(check()), what)

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function createSession(): Promise<string> {
  const { json } = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd })
  return SessionView.parse(json).id
}

async function createTerminal(sessionId: string): Promise<TerminalInfo> {
  const { status, json } = await api(server, 'POST', `/api/sessions/${sessionId}/terminals`, { cols: 90, rows: 20 })
  expect(status).toBe(201)
  return TerminalInfo.parse(json)
}

async function ticketFor(id: string): Promise<string> {
  const { json } = await api(server, 'POST', `/api/terminals/${id}/ticket`)
  return TerminalTicketResponse.parse(json).ticket
}

interface Client {
  readonly ws: WebSocket
  readonly output: () => string
  readonly controls: TerminalServerControl[]
  readonly closed: Promise<void>
}

function connect(id: string, ticket: string, cursor?: number, headers: Record<string, string> = {}): Promise<Client> {
  const url = `${server.url.replace('http', 'ws')}/api/terminals/${id}/connect?ticket=${ticket}${cursor === undefined ? '' : `&cursor=${String(cursor)}`}`
  const ws = new WebSocket(url, { headers })
  opened.push(ws)
  let text = ''
  const controls: TerminalServerControl[] = []
  ws.on('message', (data, isBinary) => {
    const bytes = data as Buffer
    if (isBinary) text += bytes.toString('utf8')
    else controls.push(TerminalServerControl.parse(JSON.parse(bytes.toString('utf8'))))
  })
  const closed = new Promise<void>((resolve) => ws.once('close', () => { resolve() }))
  return new Promise((resolve, reject) => {
    ws.once('open', () => { resolve({ ws, output: () => text, controls, closed }) })
    ws.once('error', reject)
    ws.once('unexpected-response', (_req, res) => { reject(new Error(`status ${String(res.statusCode)}`)) })
  })
}

const syncedIn = (client: Client) => client.controls.some((c) => c.type === 'synced')
const typeLine = (client: Client, line: string) => { client.ws.send(Buffer.from(`${line}\r`)) }

async function ignoreHup(client: Client): Promise<void> {
  typeLine(client, 'trap "" HUP; echo trapped-$((1+1))')
  await until(() => client.output().includes('trapped-2'), 'the trap')
}

describe('terminal routes', () => {
  it('creates a terminal in the session folder, lists it, and echoes typed input over the socket', async () => {
    const sessionId = await createSession()
    const info = await createTerminal(sessionId)
    expect(info).toMatchObject({ sessionId, cwd, shell: '/bin/sh', cols: 90, rows: 20 })
    expect(TerminalsResponse.parse((await api(server, 'GET', `/api/sessions/${sessionId}/terminals`)).json).terminals.map((t) => t.id)).toEqual([info.id])

    const client = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(client), 'synced')
    typeLine(client, 'echo "in $PWD marker-$((40+2))"')

    await until(() => client.output().includes(`in ${cwd} marker-42`), 'the marker')
  })

  it('replays the output to a client that connects later, and only the tail to one that sends its cursor', async () => {
    const info = await createTerminal(await createSession())
    const first = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(first), 'synced')
    typeLine(first, 'echo before-$((1+1))')
    await until(() => first.output().includes('before-2'), 'first output')
    first.ws.close()
    await first.closed

    const reloaded = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(reloaded), 'reload synced')
    expect(reloaded.output()).toContain('before-2')
    const cursor = reloaded.controls.find((c) => c.type === 'synced')
    expect(cursor).toMatchObject({ from: 0 })

    typeLine(reloaded, 'echo after-$((2+2))')
    await until(() => reloaded.output().includes('after-4'), 'live after reload')
    reloaded.ws.close()
    await reloaded.closed

    const resumed = await connect(info.id, await ticketFor(info.id), (cursor as { cursor: number }).cursor)
    await until(() => syncedIn(resumed), 'resume synced')
    expect(resumed.output()).toContain('after-4')
    expect(resumed.output()).not.toContain('before-2')
  })

  it('resizes the pty when the client sends a resize frame', async () => {
    const info = await createTerminal(await createSession())
    const client = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(client), 'synced')

    client.ws.send(JSON.stringify({ type: 'resize', cols: 120, rows: 33 }))
    await waitFor(async () => {
      const { json } = await api(server, 'GET', `/api/sessions/${info.sessionId}/terminals`)
      return TerminalsResponse.parse(json).terminals[0]?.cols === 120
    }, 'resize applied')
    typeLine(client, 'stty size')
    await until(() => client.output().includes('33 120'), 'stty size')
  })

  it('reports the exit of the shell to the client', async () => {
    const info = await createTerminal(await createSession())
    const client = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(client), 'synced')

    typeLine(client, 'exit 5')

    await until(() => client.controls.some((c) => c.type === 'exit' && c.exit.code === 5), 'exit control')
  })

  it('refuses a socket with no ticket, a used ticket, another terminal’s ticket and an expired id', async () => {
    const sessionId = await createSession()
    const a = await createTerminal(sessionId)
    const b = await createTerminal(sessionId)

    await expect(connect(a.id, 'nope')).rejects.toThrow('status 401')
    const ticket = await ticketFor(a.id)
    await expect(connect(b.id, ticket)).rejects.toThrow('status 401')
    await expect(connect(a.id, ticket)).rejects.toThrow('status 401')
    const used = await ticketFor(a.id)
    await connect(a.id, used)
    await expect(connect(a.id, used)).rejects.toThrow('status 401')
  })

  it('refuses a request with a non-loopback Host or Origin, on the socket and over HTTP', async () => {
    const info = await createTerminal(await createSession())

    await expect(connect(info.id, await ticketFor(info.id), undefined, { Origin: 'https://evil.example' })).rejects.toThrow('status 403')
    await expect(connect(info.id, await ticketFor(info.id), undefined, { Host: 'rebind.example:80' })).rejects.toThrow('status 403')
    await expect(connect(info.id, await ticketFor(info.id), undefined, { Origin: server.url })).resolves.toBeDefined()

    const status = await new Promise<number>((resolve, reject) => {
      const { port } = new URL(server.url)
      const req = request({ host: '127.0.0.1', port, path: `/api/terminals/${info.id}/ticket`, method: 'POST', headers: { Host: 'rebind.example' } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.once('error', reject)
      req.end()
    })
    expect(status).toBe(403)
  })

  it('is off when the server listens beyond loopback', async () => {
    const lan = await startServer(await tempDir(), { host: '0.0.0.0', env: { PATH: process.env['PATH'], MISHU_DEV_FAKE_AGENT: '1' } })
    const viaLoopback = { ...lan, url: `http://127.0.0.1:${new URL(lan.url).port}` }
    try {
      const { json } = await api(viaLoopback, 'POST', '/api/sessions', { agent: 'fake', cwd })
      const { status, json: body } = await api(viaLoopback, 'POST', `/api/sessions/${SessionView.parse(json).id}/terminals`, { cols: 80, rows: 24 })
      expect(status).toBe(403)
      expect(body).toMatchObject({ error: { code: 'forbidden' } })
    } finally {
      await lan.close()
    }
  })

  it('kills the shell and what runs in it when the terminal is deleted', async () => {
    const info = await createTerminal(await createSession())
    const client = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(client), 'synced')
    typeLine(client, 'sleep 4343')
    await until(() => spawnSync('pgrep', ['-f', 'sleep 4343']).status === 0, 'the sleep')

    expect((await api(server, 'DELETE', `/api/terminals/${info.id}`)).status).toBe(200)

    expect(alive(info.pid)).toBe(false)
    expect(spawnSync('pgrep', ['-f', 'sleep 4343']).status).toBe(1)
    await client.closed.catch(() => undefined)
    expect((await api(server, 'DELETE', `/api/terminals/${info.id}`)).status).toBe(404)
  })

  it('kills the terminals of a session when the session is deleted', async () => {
    const sessionId = await createSession()
    const info = await createTerminal(sessionId)
    const client = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(client), 'synced')
    await ignoreHup(client)

    expect((await api(server, 'DELETE', `/api/sessions/${sessionId}`)).status).toBe(200)

    expect(alive(info.pid)).toBe(false)
    expect((await api(server, 'GET', '/api/sessions')).json).toEqual({ sessions: [] })
  })

  it('kills every terminal when the server stops', async () => {
    const info = await createTerminal(await createSession())
    const client = await connect(info.id, await ticketFor(info.id))
    await until(() => syncedIn(client), 'synced')
    await ignoreHup(client)

    await server.close()

    expect(alive(info.pid)).toBe(false)
    server = await startServer(dir)
  })
})
