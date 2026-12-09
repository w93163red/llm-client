import { request } from 'node:http'
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineService } from '@mishu/plugin-host'
import type { BuiltinRegistry } from '@mishu/plugin-host'
import { PluginsResponse, PluginView, SlotResponse } from '@mishu/protocol'
import { builtins } from '../src/builtins.ts'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir } from './helpers.ts'

const isBox = (value: unknown): value is { readonly n: number } => typeof value === 'object' && value !== null && 'n' in value
const Base = defineService('baseThing', isBox)

let dir = ''
let server: MishuServer | null = null

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  await server?.close()
  server = null
  await removeDir(dir)
})

const start = async (extra: BuiltinRegistry = {}): Promise<MishuServer> => {
  server = await startServer(dir, { builtins: { ...builtins({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } }), ...extra } })
  return server
}

const listed = async (s: MishuServer) => PluginsResponse.parse((await api(s, 'GET', '/api/plugins')).json)
const stateOf = async (s: MishuServer, name: string) => (await listed(s)).plugins.find((p) => p.name === name)?.state

const chain: BuiltinRegistry = {
  base: { provides: [Base], apply: (ctx) => { ctx.provide(Base, { n: 1 }) } },
  leaf: { inject: [Base], apply: (ctx) => { ctx.use(Base) } },
}

describe('GET /api/plugins', () => {
  it('lists each built-in with its state, services and whether it is essential', async () => {
    const s = await start()
    const { plugins, warnings } = await listed(s)
    expect(warnings).toEqual([])
    expect(plugins.map((p) => [p.name, p.source, p.state, p.essential])).toEqual([
      ['acp-runtime', 'builtin', 'active', true],
      ['a2ui', 'builtin', 'active', false],
      ['agent-comms', 'builtin', 'active', false],
      ['paper-pipeline', 'builtin', 'active', false],
      ['skill-review', 'builtin', 'active', false],
      ['terminal', 'builtin', 'active', false],
      ['writing', 'builtin', 'active', false],
    ])
    expect(plugins[0]).toMatchObject({ provides: ['agents', 'sessions', 'mcpServers', 'attachments'], injects: [], dependents: ['writing', 'terminal', 'skill-review', 'paper-pipeline', 'agent-comms', 'a2ui'] })
    expect(plugins[1]).toMatchObject({ provides: ['a2ui'], injects: ['sessions', 'mcpServers'], dependents: [] })
    expect(plugins[2]).toMatchObject({ provides: ['agentComms'], injects: ['sessions', 'agents', 'mcpServers'], dependents: ['paper-pipeline'] })
    expect(plugins[3]).toMatchObject({ provides: ['paperRuns'], injects: ['sessions', 'agentComms'], dependents: [] })
  })
})

describe('enable, disable and retry', () => {
  it('refuses to disable the essential plugin', async () => {
    const s = await start()
    const { status, json } = await api(s, 'POST', '/api/plugins/acp-runtime/disable', {})
    expect([status, json]).toEqual([409, { error: { code: 'conflict', message: 'acp-runtime is essential and cannot be disabled' } }])
  })

  it('disable turns the plugin and its routes off, enable turns them back on, with no request body', async () => {
    const s = await start()
    expect((await api(s, 'GET', '/api/writing/settings')).status).toBe(200)
    const off = await api(s, 'POST', '/api/plugins/writing/disable')
    expect([off.status, PluginView.parse(off.json).state, PluginView.parse(off.json).disabledReason]).toEqual([200, 'disabled', 'user'])
    expect((await api(s, 'GET', '/api/writing/settings')).status).toBe(404)
    expect(SlotResponse.parse((await api(s, 'GET', '/api/slots/panel.tab')).json).entries.map((tab) => tab.plugin)).toEqual(['agent-comms', 'agent-comms', 'paper-pipeline'])
    expect((await api(s, 'POST', '/api/plugins/writing/disable')).status).toBe(409)

    const on = await api(s, 'POST', '/api/plugins/writing/enable')
    expect([on.status, PluginView.parse(on.json).state]).toEqual([200, 'active'])
    expect((await api(s, 'GET', '/api/writing/settings')).status).toBe(200)
  })

  it('refuses to disable agent comms under the paper pipeline unless the cascade stops it, and a cascading enable brings both back', async () => {
    const s = await start()
    const refused = await api(s, 'POST', '/api/plugins/agent-comms/disable')
    expect(refused).toEqual({ status: 409, json: { error: { code: 'conflict', message: 'agent-comms is needed by paper-pipeline', dependents: ['paper-pipeline'] } } })

    await api(s, 'POST', '/api/plugins/agent-comms/disable', { cascade: true })
    expect([await stateOf(s, 'agent-comms'), await stateOf(s, 'paper-pipeline')]).toEqual(['disabled', 'failed'])
    expect((await api(s, 'GET', '/api/paper/runs')).status).toBe(404)

    await api(s, 'POST', '/api/plugins/agent-comms/enable', { cascade: true })
    expect([await stateOf(s, 'agent-comms'), await stateOf(s, 'paper-pipeline')]).toEqual(['active', 'active'])
    expect((await api(s, 'GET', '/api/paper/runs')).status).toBe(200)
  })

  it('skill-review routes answer again after it is enabled at run time', async () => {
    const s = await start()
    await api(s, 'POST', '/api/plugins/skill-review/disable')
    expect((await api(s, 'GET', '/api/skill-review/settings')).status).toBe(404)
    await api(s, 'POST', '/api/plugins/skill-review/enable')
    expect((await api(s, 'GET', '/api/skill-review/settings')).status).toBe(200)
  })

  it('answers 404 for a plugin that does not exist', async () => {
    const s = await start()
    expect((await api(s, 'POST', '/api/plugins/ghost/enable', {})).status).toBe(404)
  })
})

describe('dependents', () => {
  it('409 names the dependents, and the cascade stops them and leaves them failed', async () => {
    const s = await start(chain)
    const refused = await api(s, 'POST', '/api/plugins/base/disable', {})
    expect(refused).toEqual({ status: 409, json: { error: { code: 'conflict', message: 'base is needed by leaf', dependents: ['leaf'] } } })
    expect(await stateOf(s, 'leaf')).toBe('active')

    const cascade = await api(s, 'POST', '/api/plugins/base/disable', { cascade: true })
    expect(cascade.status).toBe(200)
    const leaf = (await listed(s)).plugins.find((p) => p.name === 'leaf')
    expect(leaf).toMatchObject({ state: 'failed', error: { code: 'missing-service', message: 'needs service "baseThing"; its provider base is disabled (user)' } })

    await api(s, 'POST', '/api/plugins/base/enable', { cascade: true })
    expect(await stateOf(s, 'leaf')).toBe('active')
  })
})

describe('local plugins', () => {
  const entry = "export default { apply(ctx) { ctx.contribute('panel.tab', { id: 'mine', payload: { label: 'Mine' } }) } }\n"

  async function pluginFolder(name: string, host: string): Promise<string> {
    const folder = await mkdtemp(join(tmpdir(), `mishu-${name}-`))
    await writeFile(join(folder, 'package.json'), JSON.stringify({ name, version: '0.1.0', exports: { '.': './host.js' }, mishu: { manifestVersion: 1, bundle: { patch: './p.yml' }, builtin: { provides: [], inject: [] } } }))
    await writeFile(join(folder, 'host.js'), host)
    return folder
  }

  it('adds a folder, runs it, survives a restart, and uninstall leaves the folder', async () => {
    const folder = await pluginFolder('mine', entry)
    try {
      let s = await start()
      const added = await api(s, 'POST', '/api/plugins', { path: folder })
      expect(added.status).toBe(201)
      expect(PluginView.parse(added.json)).toMatchObject({ name: 'mine', source: 'local', path: folder, state: 'active', version: '0.1.0' })
      const tabs = SlotResponse.parse((await api(s, 'GET', '/api/slots/panel.tab')).json).entries
      expect(tabs.map((tab) => `${tab.plugin}/${tab.id}`)).toEqual(['mine/mine', 'writing/preview', 'agent-comms/tasks', 'agent-comms/messages', 'paper-pipeline/run'])

      await server?.close()
      server = null
      s = await start()
      expect(await stateOf(s, 'mine')).toBe('active')

      expect((await api(s, 'DELETE', '/api/plugins/mine')).status).toBe(200)
      expect(await stateOf(s, 'mine')).toBeUndefined()
      expect((await stat(join(folder, 'host.js'))).isFile()).toBe(true)
      expect(JSON.parse(await readFile(join(dir, 'plugins.json'), 'utf8'))).toEqual({ version: 1, disabled: [], local: [] })
    } finally {
      await removeDir(folder)
    }
  })

  it('answers 400 for a folder that is not a plugin and 409 for built-in removal', async () => {
    const s = await start()
    const empty = join(dir, 'empty')
    await mkdir(empty)
    const bad = await api(s, 'POST', '/api/plugins', { path: empty })
    expect([bad.status, bad.json]).toEqual([400, { error: { code: 'bad-request', message: `${empty} has no package.json with a "mishu" key` } }])
    expect((await api(s, 'POST', '/api/plugins', { path: 'relative/dir' })).status).toBe(400)
    const builtIn = await api(s, 'DELETE', '/api/plugins/skill-review')
    expect([builtIn.status, builtIn.json]).toEqual([409, { error: { code: 'conflict', message: 'skill-review is built in and cannot be removed; disable it instead' } }])
  })

  it('shows a start error and retry runs the fixed file', async () => {
    const folder = await pluginFolder('fixme', 'export default { apply() { throw new Error("config missing") } }\n')
    try {
      const s = await start()
      await api(s, 'POST', '/api/plugins', { path: folder })
      const failed = (await listed(s)).plugins.find((p) => p.name === 'fixme')
      expect(failed).toMatchObject({ state: 'failed', error: { code: 'apply-failed', message: 'config missing' } })
      await writeFile(join(folder, 'host.js'), entry)
      const retried = await api(s, 'POST', '/api/plugins/fixme/retry', {})
      expect(PluginView.parse(retried.json).state).toBe('active')
    } finally {
      await removeDir(folder)
    }
  })
})

describe('the loopback guard', () => {
  function raw(s: MishuServer, headers: Record<string, string>, method = 'GET', path = '/api/plugins'): Promise<number> {
    const { port } = new URL(s.url)
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: Number(port), method, path, headers }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })
  }

  it('refuses a request whose Host or Origin is not loopback, on every plugin route', async () => {
    const s = await start(chain)
    const { port } = new URL(s.url)
    const local = `127.0.0.1:${port}`
    expect(await raw(s, { host: local })).toBe(200)
    expect(await raw(s, { host: local, origin: `http://127.0.0.1:${port}` })).toBe(200)
    expect(await raw(s, { host: local, origin: `http://localhost:${port}` })).toBe(403)
    expect(await raw(s, { host: `evil.example:${port}` })).toBe(403)
    expect(await raw(s, { host: local, origin: 'http://evil.example' })).toBe(403)
    expect(await raw(s, { host: local, origin: 'null' })).toBe(403)
    expect(await raw(s, { host: `192.168.1.20:${port}` })).toBe(403)
    for (const [method, path] of [['POST', '/api/plugins/leaf/disable'], ['POST', '/api/plugins'], ['DELETE', '/api/plugins/leaf']] as const) {
      expect(await raw(s, { host: `evil.example:${port}` }, method, path)).toBe(403)
    }
    expect(await stateOf(s, 'leaf')).toBe('active')
  })
})

describe('the saved choices', () => {
  it('a disabled plugin stays disabled after the server restarts', async () => {
    let s = await start()
    await api(s, 'POST', '/api/plugins/skill-review/disable')
    await server?.close()
    server = null
    s = await start()
    expect((await listed(s)).plugins.find((p) => p.name === 'skill-review')).toMatchObject({ state: 'disabled', disabledReason: 'user' })
    expect((await api(s, 'GET', '/api/skill-review/settings')).status).toBe(404)
  })
})
