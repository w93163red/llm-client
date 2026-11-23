import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { request } from 'node:http'
import { join, resolve } from 'node:path'
import { isolationEnv } from '../../../../scripts/verify/isolation.ts'
import { VerifyServer } from '../../../../scripts/verify/server.ts'

const [runDir, ...wanted] = process.argv.slice(2)
if (runDir === undefined || wanted.length === 0) {
  console.error('usage: manager.ts <run-dir> <manager-toggle|manager-dependents|manager-local|manager-failing|manager-restart|manager-guard|manager-safe-mode|manager-crash-loop|manager-hung|manager-events|manager-restart-info|manager-start-crash|manager-skill-frames|all>...')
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
  readonly hungAttempts?: number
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

  async call(server: VerifyServer, method: string, path: string, body?: unknown): Promise<Reply> {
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

  async plugins(server: VerifyServer): Promise<Plugin[]> {
    const reply = await this.call(server, 'GET', '/api/plugins')
    return field(reply, 'plugins') as unknown as Plugin[]
  }

  async plugin(server: VerifyServer, name: string): Promise<Plugin | undefined> {
    return (await this.plugins(server)).find((p) => p.name === name)
  }

  async tabs(server: VerifyServer): Promise<string[]> {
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

interface Frame {
  readonly event: string
  readonly data: string
}

class Stream {
  readonly frames: Frame[] = []
  readonly #controller = new AbortController()
  readonly #done: Promise<void>

  constructor(url: string, dir: string, label: string) {
    this.#done = this.#read(url, join(dir, `${label}.sse.txt`))
  }

  async #read(url: string, file: string): Promise<void> {
    try {
      const response = await fetch(`${url}/api/events`, { signal: this.#controller.signal })
      if (response.body === null) return
      const decoder = new TextDecoder()
      let buffer = ''
      const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        const text = decoder.decode(chunk.value, { stream: true })
        appendFileSync(file, text)
        buffer += text
        for (let cut = buffer.indexOf('\n\n'); cut !== -1; cut = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, cut)
          buffer = buffer.slice(cut + 2)
          const event = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (event !== undefined && data !== undefined) this.frames.push({ event, data })
        }
      }
    } catch {
      return
    }
  }

  async frameWhere(match: (list: { name: string; state: string }[]) => boolean, timeoutMs = 3000): Promise<boolean> {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      const found = this.frames.some((frame) => frame.event === 'plugins' && match((JSON.parse(frame.data) as { plugins: { name: string; state: string }[] }).plugins))
      if (found) return true
      await new Promise((done) => setTimeout(done, 25))
    }
    return false
  }

  async frameOf(event: string, match: (data: unknown) => boolean, timeoutMs = 3000): Promise<boolean> {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      if (this.frames.some((frame) => frame.event === event && match(JSON.parse(frame.data) as unknown))) return true
      await new Promise((done) => setTimeout(done, 25))
    }
    return false
  }

  async close(): Promise<void> {
    this.#controller.abort()
    await this.#done
  }
}

const HINT = 'with --safe-mode or MISHU_SAFE_MODE=1 to run only the core plugins'
const hintsIn = (log: string): number => readFileSync(log, 'utf8').split(HINT).length - 1

const stateIs = (name: string, state: string) => (list: { name: string; state: string }[]) => list.find((p) => p.name === name)?.state === state

async function withServer(
  name: string,
  body: (s: Scenario, server: VerifyServer) => Promise<void>,
  options: { readonly env?: Record<string, string>; readonly args?: readonly string[] } = {},
): Promise<number> {
  const s = new Scenario(name)
  const server = new VerifyServer({ repo, dataDir: dataDir(name), log: join(root, name, 'server.log'), pidFile: join(root, `manager-server-${name}.pid`), ...options })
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

const savedLocals = (server: VerifyServer) => (JSON.parse(readFileSync(join(server.dataDir, 'plugins.json'), 'utf8')) as { local: { name: string; path: string }[] }).local

const withSecondServer = async (name: string, server: VerifyServer, options: { env?: Record<string, string>; args?: string[] }, body: (second: VerifyServer) => Promise<void>) => {
  const second = new VerifyServer({ repo, dataDir: server.dataDir, log: join(root, name, 'second-server.log'), pidFile: join(root, `manager-server-${name}-second.pid`), ...options })
  try {
    await second.start()
    await body(second)
  } finally {
    await second.stop()
  }
}

const settingsOwners = (slot: Reply): string => (field(slot, 'entries') as { plugin: string }[]).map((entry) => entry.plugin).sort().join()

const SCENARIOS: Record<string, () => Promise<number>> = {
  'manager-toggle': () =>
    withServer('manager-toggle', async (s, server) => {
      const listed = await s.plugins(server)
      s.check('the six built-in plugins are listed', listed.map((p) => `${p.name}:${p.source}:${p.state}`).join() === 'acp-runtime:builtin:active,agent-comms:builtin:active,paper-pipeline:builtin:active,skill-review:builtin:active,terminal:builtin:active,writing:builtin:active', listed)
      s.check('acp-runtime is essential and the others are not', listed.map((p) => String(p.essential)).join() === 'true,false,false,false,false,false', listed)

      const core = await s.call(server, 'POST', '/api/plugins/acp-runtime/disable', {})
      s.check('disabling the essential plugin is 409 with a reason', core.status === 409 && field(core, 'error.message') === 'acp-runtime is essential and cannot be disabled', core)

      s.check('the skill-review route answers before the disable', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 200)
      const off = await s.call(server, 'POST', '/api/plugins/skill-review/disable')
      s.check('disable answers 200 with state disabled and reason user', off.status === 200 && field(off, 'state') === 'disabled' && field(off, 'disabledReason') === 'user', off)
      s.check('the skill-review route is gone while it is disabled', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 404)
      s.check('its settings page slot is gone', settingsOwners(await s.call(server, 'GET', '/api/slots/settings.section')) === 'paper-pipeline,writing')
      s.check('disabling it again is 409 naming the state', field(await s.call(server, 'POST', '/api/plugins/skill-review/disable'), 'error.message') === 'cannot disable skill-review while it is disabled')

      const on = await s.call(server, 'POST', '/api/plugins/skill-review/enable')
      s.check('enable answers 200 with state active', on.status === 200 && field(on, 'state') === 'active', on)
      s.check('the skill-review route answers again', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 200)
      s.check('its settings page slot is back', settingsOwners(await s.call(server, 'GET', '/api/slots/settings.section')) === 'paper-pipeline,skill-review,writing')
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

  'manager-restart': () =>
    withServer('manager-restart', async (s, server) => {
      const greeter = join(fixtures, 'greeter')
      await s.call(server, 'POST', '/api/plugins/skill-review/disable')
      await s.call(server, 'POST', '/api/plugins', { path: greeter })
      await s.call(server, 'POST', '/api/plugins/agent-comms/disable', { cascade: true })
      await s.call(server, 'POST', '/api/plugins/agent-comms/enable', { cascade: true })
      await server.stop()

      await server.start()
      const skill = await s.plugin(server, 'skill-review')
      s.check('skill-review is still disabled by the user after a restart', skill?.state === 'disabled' && skill.disabledReason === 'user', skill)
      s.check('agent-comms, enabled again before the restart, runs', (await s.plugin(server, 'agent-comms'))?.state === 'active')
      const local = await s.plugin(server, 'greeter')
      s.check('the local plugin came back and runs', local?.state === 'active' && local.path === greeter, local)
      s.check('the skill-review route is still off', (await s.call(server, 'GET', '/api/skill-review/settings')).status === 404)
      await server.stop()

      const file = join(server.dataDir, 'plugins.json')
      const corrupt = '{ "version": 1, "disabled": '
      writeFileSync(file, corrupt)
      await server.start()
      const unreadable = await s.call(server, 'GET', '/api/plugins')
      const states = (await s.plugins(server)).map((p) => `${p.name}:${p.state}:${p.disabledReason ?? ''}`).join()
      s.check('a corrupt plugins.json reports why', field(unreadable, 'configError') === 'not valid JSON', unreadable)
      s.check('only the essential plugin runs', states === 'acp-runtime:active:,agent-comms:disabled:config-unreadable,paper-pipeline:disabled:config-unreadable,skill-review:disabled:config-unreadable,terminal:disabled:config-unreadable,writing:disabled:config-unreadable', states)
      const refused = await s.call(server, 'POST', '/api/plugins/skill-review/enable', {})
      s.check('changes are refused with 409 and the file is untouched', refused.status === 409 && readFileSync(file, 'utf8') === corrupt, refused)
    }),

  'manager-safe-mode': () =>
    withServer('manager-safe-mode', async (s, server) => {
      const greeter = join(fixtures, 'greeter')
      await s.call(server, 'POST', '/api/plugins', { path: greeter })
      await s.call(server, 'POST', '/api/plugins/skill-review/disable')
      const file = join(server.dataDir, 'plugins.json')
      const saved = readFileSync(file, 'utf8')
      const summary = (list: Plugin[]) => list.map((p) => `${p.name}:${p.state}:${p.disabledReason ?? ''}`).join()

      const on = await s.call(server, 'POST', '/api/plugins/safe-mode', { on: true })
      s.check('entering safe mode answers 200 with safeMode true', on.status === 200 && field(on, 'safeMode') === true, on)
      s.check(
        'only the core plugin runs; the user choice keeps its reason and the rest say safe-mode',
        summary(await s.plugins(server)) === 'acp-runtime:active:,agent-comms:disabled:safe-mode,paper-pipeline:disabled:safe-mode,skill-review:disabled:user,terminal:disabled:safe-mode,writing:disabled:safe-mode,greeter:disabled:safe-mode',
        summary(await s.plugins(server)),
      )
      s.check('the routes of the stopped plugins are gone', (await s.call(server, 'GET', '/api/comms/teams')).status === 404 && !(await s.tabs(server)).includes('greeter/greeter'))
      const refused = await s.call(server, 'POST', '/api/plugins/agent-comms/enable', {})
      s.check('enable is 409 and says why', refused.status === 409 && field(refused, 'error.message') === 'agent-comms stays disabled while Mishu runs in safe mode', refused)
      s.check('plugins.json is byte for byte what it was', readFileSync(file, 'utf8') === saved)
      s.check('the core server still answers', (await s.call(server, 'GET', '/api/agents')).status === 200)

      const off = await s.call(server, 'POST', '/api/plugins/safe-mode', { on: false })
      s.check('Restart normally answers 200 with safeMode false', off.status === 200 && field(off, 'safeMode') === false, off)
      s.check(
        'everything safe mode stopped runs again and the user choice is still off',
        summary(await s.plugins(server)) === 'acp-runtime:active:,agent-comms:active:,paper-pipeline:active:,skill-review:disabled:user,terminal:active:,writing:active:,greeter:active:',
        summary(await s.plugins(server)),
      )
      s.check('the comms route and the local tab are back', (await s.call(server, 'GET', '/api/comms/teams')).status === 200 && (await s.tabs(server)).includes('greeter/greeter'))
      s.check('plugins.json is still byte for byte what it was', readFileSync(file, 'utf8') === saved)
      s.check('a body that is not {on: boolean} is 400', (await s.call(server, 'POST', '/api/plugins/safe-mode', { on: 'yes' })).status === 400)
      await server.stop()

      await withSecondServer('manager-safe-mode', server, { env: { MISHU_SAFE_MODE: '1' } }, async (second) => {
        const list = await s.plugins(second)
        s.check('MISHU_SAFE_MODE=1 starts the server with only the core plugin', summary(list) === 'acp-runtime:active:,agent-comms:disabled:safe-mode,paper-pipeline:disabled:safe-mode,skill-review:disabled:user,terminal:disabled:safe-mode,writing:disabled:safe-mode,greeter:disabled:safe-mode', summary(list))
        s.check('and the saved choices are untouched by that start', readFileSync(file, 'utf8') === saved)
        s.check('the page can read that it is in safe mode', field(await s.call(second, 'GET', '/api/plugins'), 'safeMode') === true)
        await s.call(second, 'POST', '/api/plugins/safe-mode', { on: false })
        s.check('a server started in safe mode can leave it', (await s.plugin(second, 'agent-comms'))?.state === 'active')
      })
      await withSecondServer('manager-safe-mode', server, { args: ['--safe-mode'] }, async (second) => {
        s.check('--safe-mode does the same', field(await s.call(second, 'GET', '/api/plugins'), 'safeMode') === true && (await s.plugin(second, 'terminal'))?.disabledReason === 'safe-mode')
      })
    }),

  'manager-crash-loop': () =>
    withServer('manager-crash-loop', async (s, server) => {
      const log = join(root, 'manager-crash-loop', 'server.log')
      s.check('a first healthy start shows no crash loop', field(await s.call(server, 'GET', '/api/plugins'), 'crashLoop') === null)
      s.check('and prints no safe-mode hint', hintsIn(log) === 0)
      await server.crash()
      await server.start()
      await server.crash()
      await server.start()
      s.check('two boots that never ended cleanly are not yet a loop', field(await s.call(server, 'GET', '/api/plugins'), 'crashLoop') === null)
      s.check('and still no hint', hintsIn(log) === 0)
      await server.crash()
      await server.start()
      s.check('the start after the third crash prints one line naming --safe-mode and MISHU_SAFE_MODE=1', hintsIn(log) === 1, readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('safe')))
      const loop = await s.call(server, 'GET', '/api/plugins')
      s.check('the boot after the third one that was killed reports 3 within 300 seconds', same(field(loop, 'crashLoop'), { count: 3, windowSeconds: 300 }), loop)
      s.check('it only offers: every plugin still started', (await s.plugins(server)).every((p) => p.state === 'active'))
      const boots = JSON.parse(readFileSync(join(server.dataDir, 'boots.json'), 'utf8')) as { endedAt?: number }[]
      s.check('boots.json holds four records and none ended cleanly', boots.length === 4 && boots.every((b) => b.endedAt === undefined), boots)
      const safe = await s.call(server, 'POST', '/api/plugins/safe-mode', { on: true })
      s.check('once in safe mode the offer goes away', field(safe, 'crashLoop') === null && field(safe, 'safeMode') === true, safe)
      await server.stop()
      await server.start()
      s.check('a clean shutdown ends the loop: the next start shows no offer', field(await s.call(server, 'GET', '/api/plugins'), 'crashLoop') === null)
      s.check('and prints no second hint', hintsIn(log) === 1)
      const after = JSON.parse(readFileSync(join(server.dataDir, 'boots.json'), 'utf8')) as { endedAt?: number }[]
      s.check('the clean boot recorded its end', after.filter((b) => b.endedAt !== undefined).length === 1, after)
    }),

  'manager-hung': () =>
    withServer('manager-hung', async (s, server) => {
      const folder = join(dataDir('manager-hung', '-plugin'), 'hangs-apply')
      cpSync(join(fixtures, 'hangs-apply'), folder, { recursive: true })
      const starts = () => readFileSync(join(folder, 'starts.log'), 'utf8').trim().split('\n').length
      const added = await s.call(server, 'POST', '/api/plugins', { path: folder })
      s.check(
        'the plugin whose start never finishes fails with apply-timeout and reports one unfinished start',
        field(added, 'state') === 'failed' && field(added, 'error.code') === 'apply-timeout' && field(added, 'hungAttempts') === 1,
        added,
      )
      s.check('it started once', starts() === 1)

      const refused = await s.call(server, 'POST', '/api/plugins/hangs-apply/retry', {})
      s.check(
        'Retry without confirmation is 409 hung-attempt and says a second copy would run',
        refused.status === 409 &&
          field(refused, 'error.code') === 'hung-attempt' &&
          field(refused, 'error.message') === 'an earlier start of hangs-apply never finished and may still hold ports or files; starting it again runs a second copy next to it',
        refused,
      )
      s.check('nothing was started by the refusal', starts() === 1 && (await s.plugin(server, 'hangs-apply'))?.state === 'failed')

      const confirmed = await s.call(server, 'POST', '/api/plugins/hangs-apply/retry', { confirmHung: true })
      s.check('Retry with confirmHung runs it again and the plugin is hung a second time', confirmed.status === 200 && field(confirmed, 'hungAttempts') === 2, confirmed)
      s.check('the fixture proves it: two copies were started', starts() === 2)

      const off = await s.call(server, 'POST', '/api/plugins/hangs-apply/disable', {})
      s.check('a hung plugin can still be disabled', off.status === 200 && field(off, 'state') === 'disabled', off)
      const enable = await s.call(server, 'POST', '/api/plugins/hangs-apply/enable', {})
      s.check('and enabling it asks the same question', enable.status === 409 && field(enable, 'error.code') === 'hung-attempt', enable)
      s.check('uninstall needs no confirmation', (await s.call(server, 'DELETE', '/api/plugins/hangs-apply')).status === 200)
    }),

  'manager-events': () =>
    withServer('manager-events', async (s, server) => {
      const dir = join(root, 'manager-events')
      const first = new Stream(server.url, dir, 'stream-1')
      s.check('the stream opens with the whole plugin list', await first.frameWhere(stateIs('terminal', 'active')))
      const seen = first.frames.length
      await s.call(server, 'POST', '/api/plugins/terminal/disable', {})
      s.check('a change made by a request arrives on the stream without another request', await first.frameWhere(stateIs('terminal', 'disabled'), 1500))
      s.check('and the stream sent a frame for it', first.frames.length > seen)
      await first.close()

      await s.call(server, 'POST', '/api/plugins/agent-comms/disable', { cascade: true })
      const second = new Stream(server.url, dir, 'stream-2')
      s.check('a reconnect gets the change made while it was away in its first frame', await second.frameWhere(stateIs('agent-comms', 'disabled')))
      const firstFrame = JSON.parse(second.frames[0]?.data ?? 'null') as { plugins: { name: string; state: string }[] } | null
      s.check('the first frame already has both changes', firstFrame?.plugins.find((p) => p.name === 'agent-comms')?.state === 'disabled' && firstFrame.plugins.find((p) => p.name === 'terminal')?.state === 'disabled', firstFrame)

      await server.stop()
      await server.start()
      const third = new Stream(server.url, dir, 'stream-3')
      s.check('after a server restart a new stream shows the saved choices', await third.frameWhere(stateIs('agent-comms', 'disabled')))
      await s.call(server, 'POST', '/api/plugins/agent-comms/enable', { cascade: true })
      s.check('and keeps pushing', await third.frameWhere(stateIs('agent-comms', 'active'), 1500))
      await second.close()
      await third.close()
    }),

  'manager-restart-info': async () => {
    const plain = await withServer('manager-restart-info', async (s, server) => {
      const route = await s.call(server, 'GET', '/api/plugins')
      s.check('a server started by hand says it must be restarted by hand', field(route, 'server.restart') === 'manual', route)
      const stream = new Stream(server.url, join(root, 'manager-restart-info'), 'stream')
      s.check('the stream frame carries the same server id as the route', await stream.frameOf('plugins', (data) => (data as { server: { id: string } }).server.id === field(route, 'server.id')))
      await stream.close()
      const first = field(route, 'server.id')
      await server.stop()
      await server.start()
      const second = field(await s.call(server, 'GET', '/api/plugins'), 'server.id')
      s.check('a restarted server has a different id, which is how the page knows the new one answered', typeof second === 'string' && second !== first, { first, second })
      s.check('start crashes are not reported outside safe mode', field(await s.call(server, 'GET', '/api/plugins'), 'server.startCrashes') === null)
    })
    const shell = await withServer(
      'manager-restart-info-shell',
      async (s, server) => {
        const route = await s.call(server, 'GET', '/api/plugins')
        s.check('a server started by the desktop shell (MISHU_SHELL=1) says the page can restart it', field(route, 'server.restart') === 'shell', route)
        s.check('and reports the start crashes the shell counted while it is in safe mode', field(route, 'safeMode') === true && field(route, 'server.startCrashes') === 3, route)
        const off = await s.call(server, 'POST', '/api/plugins/safe-mode', { on: false })
        s.check('leaving safe mode drops that reason', field(off, 'safeMode') === false && field(off, 'server.startCrashes') === null, off)
      },
      { env: { MISHU_SHELL: '1', MISHU_START_CRASHES: '3', MISHU_SAFE_MODE: '1' } },
    )
    return plain + shell
  },

  'manager-start-crash': () => {
    const s = new Scenario('manager-start-crash')
    const notADir = join(dataDir('manager-start-crash'), 'file')
    writeFileSync(notADir, 'not a directory')
    const run = (args: string[]) =>
      spawnSync('node', ['apps/server/src/main.ts', ...args], { cwd: repo, encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...isolationEnv(scratch), MISHU_DEV_FAKE_AGENT: '1', MISHU_DATA_DIR: join(notADir, 'data'), MISHU_PORT: '0' } })
    const crashed = run([])
    writeFileSync(join(root, 'manager-start-crash', 'crash.stderr.txt'), crashed.stderr)
    s.check('a server that cannot start exits non-zero', crashed.status !== null && crashed.status !== 0 && crashed.status !== 3, crashed.status)
    s.check('and its stderr hints at --safe-mode and MISHU_SAFE_MODE=1', crashed.stderr.includes(HINT), crashed.stderr.slice(-300))
    const safe = run(['--safe-mode'])
    s.check('the hint is not printed when safe mode is already on', !safe.stderr.includes(HINT), safe.stderr.slice(-300))
    return Promise.resolve(s.failed)
  },

  'manager-skill-frames': () => {
    const home = dataDir('manager-skill-frames', '-home')
    return withServer(
      'manager-skill-frames',
      async (s, server) => {
        const dir = join(root, 'manager-skill-frames')
        const library = join(server.dataDir, 'skills')
        const stream = new Stream(server.url, dir, 'stream')
        const review = (match: (frame: { settings: { threshold: number }; skills: { name: string; autoUpdate: boolean }[] } | null) => boolean) =>
          stream.frameOf('skill-review', (data) => match(data as never))
        s.check('the stream opens with a skill-review frame: the default threshold, an empty log', await review((f) => f?.settings.threshold === 15 && (f as unknown as { log: unknown[] }).log.length === 0))
        await s.call(server, 'POST', '/api/skill-review/settings', { threshold: 4 })
        s.check('a settings change arrives on the stream without a read', await review((f) => f?.settings.threshold === 4))
        mkdirSync(join(library, 'from-disk'), { recursive: true })
        writeFileSync(join(library, 'from-disk', 'SKILL.md'), '---\nname: from-disk\n---\nsteps\n')
        s.check('a skill written into the library folder arrives on the stream', await review((f) => f?.skills.some((k) => k.name === 'from-disk' && !k.autoUpdate) === true), readFileSync(join(dir, 'stream.sse.txt'), 'utf8').slice(-400))
        await s.call(server, 'POST', '/api/skill-review/skills/from-disk', { autoUpdate: true })
        s.check('an auto-update switch arrives on the stream', await review((f) => f?.skills.some((k) => k.name === 'from-disk' && k.autoUpdate) === true))
        await s.call(server, 'POST', '/api/plugins/skill-review/disable', {})
        s.check('turning the plugin off sends a null frame', await stream.frameOf('skill-review', (data) => data === null))
        await s.call(server, 'POST', '/api/plugins/skill-review/enable', {})
        const count = stream.frames.filter((f) => f.event === 'skill-review').length
        s.check('turning it on sends the frame again', await review((f) => f?.settings.threshold === 4 && stream.frames.filter((x) => x.event === 'skill-review').length > count))
        await stream.close()
        const second = new Stream(server.url, dir, 'stream-2')
        s.check('a new connection gets the current frame first, no request needed', await second.frameOf('skill-review', (data) => (data as { settings: { threshold: number } } | null)?.settings.threshold === 4))
        await second.close()
      },
      { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') } },
    )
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
      s.check('an Origin equal to the Host answers 200', (await raw('GET', '/api/plugins', { host: local, origin: `http://${local}` })) === 200)
      s.check('a localhost Origin that differs from the Host is 403', (await raw('GET', '/api/plugins', { host: local, origin: `http://localhost:${String(server.port)}` })) === 403)
      s.check('a foreign Host is 403', (await raw('GET', '/api/plugins', { host: `rebind.example:${String(server.port)}` })) === 403)
      s.check('a foreign Origin is 403', (await raw('POST', '/api/plugins/skill-review/disable', { host: local, origin: 'http://evil.example' })) === 403)
      s.check('a LAN Host is 403', (await raw('DELETE', '/api/plugins/skill-review', { host: `192.168.1.20:${String(server.port)}` })) === 403)
      s.check('the event stream refuses a foreign Host too', (await raw('GET', '/api/events', { host: `rebind.example:${String(server.port)}` })) === 403)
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
