import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join, resolve } from 'node:path'
import { reserveFreePort } from '../../../../scripts/verify/ports.ts'

const [runDir, ...wanted] = process.argv.slice(2)
if (runDir === undefined || wanted.length === 0) {
  console.error('usage: manager.ts <run-dir> <manager-toggle|manager-dependents|manager-local|manager-failing|manager-restart|manager-guard|all>...')
  process.exit(2)
}

const root: string = runDir
const repo = resolve(import.meta.dirname, '../../../..')
const fixtures = join(repo, 'packages/plugin-host/test/fixtures/plugins')
const scratch = readFileSync(join(root, 'scratch-path'), 'utf8').trim()

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

interface Reply {
  readonly status: number
  readonly body: Json
}

const field = (reply: Reply, path: string): Json =>
  path.split('.').reduce<Json>((value, key) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value[key] ?? null) : null), reply.body)

const same = (a: Json, b: Json): boolean => JSON.stringify(a) === JSON.stringify(b)

interface Plugin {
  readonly name: string
  readonly state: string
  readonly source: string
  readonly essential: boolean
  readonly path?: string
  readonly disabledReason?: string
  readonly error?: { readonly code: string; readonly message: string }
  readonly dependents: readonly string[]
}

class Server {
  #child: ChildProcess | null = null
  #port = 0

  readonly dataDir: string
  readonly log: string

  constructor(dataDir: string, log: string) {
    this.dataDir = dataDir
    this.log = log
    mkdirSync(join(log, '..'), { recursive: true })
  }

  async start(): Promise<void> {
    this.#port = await reserveFreePort()
    const child = spawn('node', ['apps/server/src/main.ts'], {
      cwd: repo,
      env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_DATA_DIR: this.dataDir, MISHU_PORT: String(this.#port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.#child = child
    child.stdout.on('data', (chunk: Buffer) => { appendFileSync(this.log, chunk) })
    child.stderr.on('data', (chunk: Buffer) => { appendFileSync(this.log, chunk) })
    writeFileSync(join(root, `manager-server-${String(child.pid)}.pid`), `${String(child.pid)}\n`)
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`the server exited with ${String(child.exitCode)}; see ${this.log}`)
      try {
        if ((await fetch(`${this.url}/api/agents`)).ok) return
      } catch {
        await new Promise((done) => setTimeout(done, 100))
      }
    }
    throw new Error(`the server did not answer; see ${this.log}`)
  }

  get url(): string {
    return `http://127.0.0.1:${String(this.#port)}`
  }

  get port(): number {
    return this.#port
  }

  async stop(): Promise<void> {
    const child = this.#child
    this.#child = null
    if (child === null || child.exitCode !== null) return
    const exited = new Promise<void>((done) => child.once('exit', () => { done() }))
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    await exited
    clearTimeout(timer)
  }
}

class Scenario {
  failed = 0
  readonly #dir: string
  #requests = 0

  readonly name: string

  constructor(name: string) {
    this.name = name
    this.#dir = join(root, name)
    rmSync(this.#dir, { recursive: true, force: true })
    mkdirSync(this.#dir, { recursive: true })
  }

  check(label: string, ok: boolean, got?: unknown): void {
    const line = ok ? `PASS ${label}` : `FAIL ${label} (got: ${JSON.stringify(got)})`
    console.log(`${this.name}: ${line}`)
    appendFileSync(join(this.#dir, 'assertions.txt'), `${line}\n`)
    if (!ok) this.failed += 1
  }

  async call(server: Server, method: string, path: string, body?: unknown): Promise<Reply> {
    this.#requests += 1
    const stem = join(this.#dir, `${String(this.#requests).padStart(2, '0')}-${method}-${path.replace(/[^A-Za-z0-9]+/g, '-')}`)
    writeFileSync(`${stem}.request.txt`, `${method} ${server.url}${path}\n${body === undefined ? '' : JSON.stringify(body)}\n`)
    const response = await fetch(`${server.url}${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    const text = await response.text()
    writeFileSync(`${stem}.response.json`, text)
    writeFileSync(`${stem}.status.txt`, `${String(response.status)}\n`)
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as Json) }
  }

  async plugins(server: Server): Promise<Plugin[]> {
    const reply = await this.call(server, 'GET', '/api/plugins')
    return field(reply, 'plugins') as unknown as Plugin[]
  }

  async plugin(server: Server, name: string): Promise<Plugin | undefined> {
    return (await this.plugins(server)).find((p) => p.name === name)
  }

  async tabs(server: Server): Promise<string[]> {
    const reply = await this.call(server, 'GET', '/api/slots/panel.tab')
    return (field(reply, 'entries') as unknown as { plugin: string; id: string }[]).map((e) => `${e.plugin}/${e.id}`)
  }
}

const dataDir = (name: string, suffix = '') => {
  const dir = join(scratch, `${name}${suffix}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  return dir
}

async function withServer(name: string, body: (s: Scenario, server: Server) => Promise<void>): Promise<number> {
  const s = new Scenario(name)
  const server = new Server(dataDir(name), join(root, name, 'server.log'))
  try {
    await server.start()
    await body(s, server)
  } catch (error) {
    s.check(`the scenario ran to the end: ${error instanceof Error ? error.message : String(error)}`, false)
  } finally {
    await server.stop()
  }
  return s.failed
}

const savedLocals = (server: Server) => (JSON.parse(readFileSync(join(server.dataDir, 'plugins.json'), 'utf8')) as { local: { name: string; path: string }[] }).local

const SCENARIOS: Record<string, () => Promise<number>> = {
  'manager-toggle': () =>
    withServer('manager-toggle', async (s, server) => {
      const listed = await s.plugins(server)
      s.check('the four built-in plugins are listed', listed.map((p) => `${p.name}:${p.source}:${p.state}`).join() === 'acp-runtime:builtin:active,agent-comms:builtin:active,skill-review:builtin:active,terminal:builtin:active', listed)
      s.check('acp-runtime is essential and the others are not', listed.map((p) => String(p.essential)).join() === 'true,false,false,false', listed)

      const core = await s.call(server, 'POST', '/api/plugins/acp-runtime/disable', {})
      s.check('disabling the essential plugin is 409 with a reason', core.status === 409 && field(core, 'error.message') === 'acp-runtime is essential and cannot be disabled', core)

      s.check('the skill-review route answers before the disable', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 200)
      const off = await s.call(server, 'POST', '/api/plugins/skill-review/disable')
      s.check('disable answers 200 with state disabled and reason user', off.status === 200 && field(off, 'state') === 'disabled' && field(off, 'disabledReason') === 'user', off)
      s.check('the skill-review route is gone while it is disabled', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 404)
      s.check('its settings page slot is gone', same(field(await s.call(server, 'GET', '/api/slots/settings.section'), 'entries'), []))
      s.check('disabling it again is 409 naming the state', field(await s.call(server, 'POST', '/api/plugins/skill-review/disable'), 'error.message') === 'cannot disable skill-review while it is disabled')

      const on = await s.call(server, 'POST', '/api/plugins/skill-review/enable')
      s.check('enable answers 200 with state active', on.status === 200 && field(on, 'state') === 'active', on)
      s.check('the skill-review route answers again', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 200)
      s.check('its settings page slot is back', (field(await s.call(server, 'GET', '/api/slots/settings.section'), 'entries') as Json[]).length === 1)
      s.check('enabling an unknown plugin is 404', (await s.call(server, 'POST', '/api/plugins/ghost/enable', {})).status === 404)
    }),

  'manager-dependents': () =>
    withServer('manager-dependents', async (s, server) => {
      s.check('the greeter fixture is added', (await s.call(server, 'POST', '/api/plugins', { path: join(fixtures, 'greeter') })).status === 201)
      const consumer = await s.call(server, 'POST', '/api/plugins', { path: join(fixtures, 'consumer') })
      s.check('the consumer fixture is added and runs on greeter', field(consumer, 'state') === 'active', consumer)
      s.check('greeter lists consumer as a dependent', (await s.plugin(server, 'greeter'))?.dependents.join() === 'consumer')
      const tabs = await s.call(server, 'GET', '/api/slots/panel.tab')
      const greeting = (field(tabs, 'entries') as unknown as { plugin: string; payload: { label: string } }[]).find((entry) => entry.plugin === 'consumer')
      s.check('the consumer tab carries the greeter value', greeting?.payload.label === 'hello Mishu', tabs)

      const refused = await s.call(server, 'POST', '/api/plugins/greeter/disable', {})
      s.check(
        'disabling greeter is 409 and names consumer',
        refused.status === 409 && same(field(refused, 'error.dependents'), ['consumer']) && field(refused, 'error.message') === 'greeter is needed by consumer',
        refused,
      )
      s.check('nothing changed after the 409', (await s.plugin(server, 'consumer'))?.state === 'active' && (await s.plugin(server, 'greeter'))?.state === 'active')

      const cascade = await s.call(server, 'POST', '/api/plugins/greeter/disable', { cascade: true })
      s.check('the cascade disables greeter', cascade.status === 200 && field(cascade, 'state') === 'disabled', cascade)
      const stopped = await s.plugin(server, 'consumer')
      s.check(
        'consumer is failed with missing-service naming the disabled provider',
        stopped?.state === 'failed' && stopped.error?.code === 'missing-service' && stopped.error.message === 'needs service "greeter"; its provider greeter is disabled (user)',
        stopped,
      )
      s.check('the consumer tab is gone', !(await s.tabs(server)).includes('consumer/greeting'))

      const back = await s.call(server, 'POST', '/api/plugins/greeter/enable', { cascade: true })
      s.check('enabling greeter with a cascade answers 200', back.status === 200 && field(back, 'state') === 'active', back)
      s.check('consumer runs again', (await s.plugin(server, 'consumer'))?.state === 'active' && (await s.tabs(server)).includes('consumer/greeting'))
    }),

  'manager-local': () =>
    withServer('manager-local', async (s, server) => {
      const greeter = join(fixtures, 'greeter')
      const added = await s.call(server, 'POST', '/api/plugins', { path: greeter })
      s.check(
        'adding a fixture folder answers 201 with source local, its path and version',
        added.status === 201 && field(added, 'source') === 'local' && field(added, 'path') === greeter && field(added, 'version') === '1.0.0' && field(added, 'state') === 'active',
        added,
      )
      s.check('it contributes its tab', (await s.tabs(server)).includes('greeter/greeter'))
      const saved = savedLocals(server)
      s.check('plugins.json keeps the folder path, not a copy', saved.length === 1 && saved[0]?.path === greeter, saved)
      s.check('adding it twice is 409', (await s.call(server, 'POST', '/api/plugins', { path: greeter })).status === 409)
      s.check('a folder with no manifest is 400', (await s.call(server, 'POST', '/api/plugins', { path: join(fixtures, 'orphan', 'nope') })).status === 400)
      s.check('a built-in cannot be removed', (await s.call(server, 'DELETE', '/api/plugins/skill-review')).status === 409)

      const removed = await s.call(server, 'DELETE', '/api/plugins/greeter')
      s.check('uninstall answers 200', removed.status === 200, removed)
      s.check('the plugin and its tab are gone', (await s.plugin(server, 'greeter')) === undefined && !(await s.tabs(server)).includes('greeter/greeter'))
      s.check('the folder is still there', existsSync(join(greeter, 'host.js')) && existsSync(join(greeter, 'package.json')))
      s.check('plugins.json forgot the path', savedLocals(server).length === 0)
    }),

  'manager-failing': () =>
    withServer('manager-failing', async (s, server) => {
      const folder = join(dataDir('manager-failing', '-plugin'), 'needs-fix')
      cpSync(join(fixtures, 'needs-fix'), folder, { recursive: true })
      const added = await s.call(server, 'POST', '/api/plugins', { path: folder })
      s.check(
        'the broken plugin is added and fails at start with its own message',
        added.status === 201 && field(added, 'state') === 'failed' && field(added, 'error.code') === 'apply-failed' && field(added, 'error.message') === 'settings file missing',
        added,
      )
      s.check('the list shows the same error', (await s.plugin(server, 'needs-fix'))?.error?.message === 'settings file missing')
      s.check('it contributes nothing', !(await s.tabs(server)).includes('needs-fix/fixed'))
      const early = await s.call(server, 'POST', '/api/plugins/needs-fix/retry', {})
      s.check('retry before the fix fails again with the same error', field(early, 'state') === 'failed' && field(early, 'error.message') === 'settings file missing', early)
      cpSync(join(folder, 'host.fixed.js'), join(folder, 'host.js'))
      const retried = await s.call(server, 'POST', '/api/plugins/needs-fix/retry', {})
      s.check('retry after the fix is active', retried.status === 200 && field(retried, 'state') === 'active', retried)
      s.check('the fixed entry is the one that ran', (await s.tabs(server)).includes('needs-fix/fixed'))
      s.check('retry on a running plugin is 409', (await s.call(server, 'POST', '/api/plugins/needs-fix/retry', {})).status === 409)
    }),

  'manager-restart': async () => {
    const s = new Scenario('manager-restart')
    const dir = dataDir('manager-restart')
    const server = new Server(dir, join(root, 'manager-restart', 'server.log'))
    const greeter = join(fixtures, 'greeter')
    try {
      await server.start()
      await s.call(server, 'POST', '/api/plugins/skill-review/disable')
      await s.call(server, 'POST', '/api/plugins', { path: greeter })
      await s.call(server, 'POST', '/api/plugins/agent-comms/disable')
      await s.call(server, 'POST', '/api/plugins/agent-comms/enable')
      await server.stop()

      await server.start()
      const skill = await s.plugin(server, 'skill-review')
      s.check('skill-review is still disabled by the user after a restart', skill?.state === 'disabled' && skill.disabledReason === 'user', skill)
      s.check('agent-comms, enabled again before the restart, runs', (await s.plugin(server, 'agent-comms'))?.state === 'active')
      const local = await s.plugin(server, 'greeter')
      s.check('the local plugin came back and runs', local?.state === 'active' && local.path === greeter, local)
      s.check('the skill-review route is still off', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 404)
      await server.stop()

      const file = join(dir, 'plugins.json')
      const corrupt = '{ "version": 1, "disabled": '
      writeFileSync(file, corrupt)
      await server.start()
      const unreadable = await s.call(server, 'GET', '/api/plugins')
      const states = (await s.plugins(server)).map((p) => `${p.name}:${p.state}:${p.disabledReason ?? ''}`).join()
      s.check('a corrupt plugins.json reports why', field(unreadable, 'configError') === 'not valid JSON', unreadable)
      s.check('only the essential plugin runs', states === 'acp-runtime:active:,agent-comms:disabled:config-unreadable,skill-review:disabled:config-unreadable,terminal:disabled:config-unreadable', states)
      const refused = await s.call(server, 'POST', '/api/plugins/skill-review/enable', {})
      s.check('changes are refused with 409 and the file is untouched', refused.status === 409 && readFileSync(file, 'utf8') === corrupt, refused)
    } catch (error) {
      s.check(`the scenario ran to the end: ${error instanceof Error ? error.message : String(error)}`, false)
    } finally {
      await server.stop()
    }
    return s.failed
  },

  'manager-guard': () =>
    withServer('manager-guard', async (s, server) => {
      const raw = (method: string, path: string, headers: Record<string, string>) =>
        new Promise<number>((done, fail) => {
          const req = request({ host: '127.0.0.1', port: server.port, method, path, headers }, (res) => {
            res.resume()
            done(res.statusCode ?? 0)
          })
          req.on('error', fail)
          req.end()
        })
      const local = `127.0.0.1:${String(server.port)}`
      s.check('a loopback Host answers 200', (await raw('GET', '/api/plugins', { host: local })) === 200)
      s.check('a localhost Origin answers 200', (await raw('GET', '/api/plugins', { host: local, origin: `http://localhost:${String(server.port)}` })) === 200)
      s.check('a foreign Host is 403', (await raw('GET', '/api/plugins', { host: `rebind.example:${String(server.port)}` })) === 403)
      s.check('a foreign Origin is 403', (await raw('POST', '/api/plugins/skill-review/disable', { host: local, origin: 'http://evil.example' })) === 403)
      s.check('a LAN Host is 403', (await raw('DELETE', '/api/plugins/skill-review', { host: `192.168.1.20:${String(server.port)}` })) === 403)
      s.check('the refused disable changed nothing', (await s.plugin(server, 'skill-review'))?.state === 'active')
    }),
}

let failures = 0
const names = wanted.includes('all') ? Object.keys(SCENARIOS) : wanted
for (const name of names) {
  const run = SCENARIOS[name]
  if (run === undefined) {
    console.error(`unknown scenario: ${name}`)
    process.exit(2)
  }
  failures += await run()
}
console.log(failures === 0 ? 'all manager checks passed' : `${String(failures)} manager check(s) failed`)
process.exitCode = failures === 0 ? 0 : 1
