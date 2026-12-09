import { cpSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BuiltinRegistry } from '@mishu/plugin-host'
import { PluginsFrame, PluginsResponse } from '@mishu/protocol'
import { BootLog, CRASH_WINDOW_MS } from '../src/boot-log.ts'
import { builtins as realBuiltins } from '../src/builtins.ts'
import { resolveConfig } from '../src/config.ts'
import { SAFE_MODE_HINT } from '../src/server.ts'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir } from './helpers.ts'
import type { Frame } from './helpers.ts'

let dir = ''
let server: MishuServer | null = null

beforeEach(async () => {
  dir = await tempDir()
})
const closeServer = async () => {
  await server?.close()
  server = null
}

afterEach(async () => {
  await closeServer()
  await removeDir(dir)
})

const start = async (extra: Parameters<typeof startServer>[1] = {}, builtins: BuiltinRegistry = {}): Promise<MishuServer> => {
  server = await startServer(dir, { builtins: { ...realBuiltins({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } }), ...builtins }, ...extra })
  return server
}

const plugins = (frame: Frame | undefined) => PluginsResponse.parse(JSON.parse(frame?.data ?? 'null'))
const stateIn = (frame: Frame | undefined, name: string) => plugins(frame).plugins.find((p) => p.name === name)?.state
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

describe('GET /api/events', () => {
  it('opens with the whole plugin list, then pushes each change without being asked', async () => {
    const s = await start()
    const frames = readFrames(s, '/api/events', (seen) => seen.filter((f) => f.event === 'plugins').length >= 2)
    await pause(100)
    await api(s, 'POST', '/api/plugins/terminal/disable', {})
    const plugin = (await frames).filter((f) => f.event === 'plugins')
    expect(stateIn(plugin[0], 'terminal')).toBe('active')
    expect(stateIn(plugin.at(-1), 'terminal')).toBe('disabled')
  })

  it('pushes a frame with a new slotsRevision when a plugin changes its rail entry, though no plugin changed state', async () => {
    let badge: (value: number) => Promise<void> = () => Promise.resolve()
    const s = await start({}, {
      counter: {
        version: '1.0.0',
        apply(ctx) {
          let remove = ctx.contribute('rail.entry', { id: 'runs', payload: { label: 'Runs', icon: 'file-text' } })
          badge = async (value) => {
            await remove()
            remove = ctx.contribute('rail.entry', { id: 'runs', payload: { label: 'Runs', icon: 'file-text', badge: { kind: 'count', value } } })
          }
        },
      },
    })
    const frames = readFrames(s, '/api/events', (seen) => seen.filter((f) => f.event === 'plugins').length >= 2)
    await pause(100)
    await badge(3)
    const plugin = (await frames).filter((f) => f.event === 'plugins').map((f) => PluginsFrame.parse(JSON.parse(f.data ?? 'null')))
    expect(plugin).toHaveLength(2)
    expect((plugin[1]?.slotsRevision ?? 0) - (plugin[0]?.slotsRevision ?? 0)).toBe(2)
    expect((await api(s, 'GET', '/api/slots/rail.entry')).json).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ plugin: 'counter', payload: { label: 'Runs', icon: 'file-text', badge: { kind: 'count', value: 3 } } })]) as unknown })
  })

  it('a client that reconnects after a change made while it was away gets the current state first', async () => {
    const s = await start()
    const first = await readFrames(s, '/api/events', (seen) => seen.some((f) => f.event === 'plugins'))
    expect(stateIn(first[0], 'terminal')).toBe('active')
    await api(s, 'POST', '/api/plugins/terminal/disable', {})
    const second = await readFrames(s, '/api/events', (seen) => seen.some((f) => f.event === 'plugins'))
    expect(stateIn(second[0], 'terminal')).toBe('disabled')
  })

  it('refuses a Host that is not loopback', async () => {
    const s = await start()
    const status = await new Promise<number>((done, fail) => {
      const req = request({ host: '127.0.0.1', port: Number(new URL(s.url).port), path: '/api/events', headers: { host: 'rebind.example' } }, (res) => {
        res.resume()
        done(res.statusCode ?? 0)
      })
      req.on('error', fail)
      req.end()
    })
    expect(status).toBe(403)
  })
})

describe('safe mode', () => {
  it('a server started with safeMode runs only the core plugin and keeps plugins.json untouched', async () => {
    await writeFile(join(dir, 'plugins.json'), JSON.stringify({ version: 1, disabled: ['terminal'], local: [] }))
    const s = await start({ safeMode: true })
    const list = PluginsResponse.parse((await api(s, 'GET', '/api/plugins')).json)
    expect(list.safeMode).toBe(true)
    expect(list.plugins.map((p) => `${p.name}:${p.state}:${p.disabledReason ?? ''}`)).toEqual([
      'acp-runtime:active:',
      'a2ui:disabled:safe-mode',
      'agent-comms:disabled:safe-mode',
      'paper-pipeline:disabled:safe-mode',
      'skill-review:disabled:safe-mode',
      'terminal:disabled:user',
      'writing:disabled:safe-mode',
    ])
    expect(JSON.parse(await readFile(join(dir, 'plugins.json'), 'utf8'))).toEqual({ version: 1, disabled: ['terminal'], local: [] })
    expect((await api(s, 'GET', '/api/comms/teams')).status).toBe(404)
  })

  it('POST /api/plugins/safe-mode switches at run time in both directions', async () => {
    const s = await start()
    const on = PluginsResponse.parse((await api(s, 'POST', '/api/plugins/safe-mode', { on: true })).json)
    expect([on.safeMode, on.plugins.map((p) => p.state).join()]).toEqual([true, 'active,disabled,disabled,disabled,disabled,disabled,disabled'])
    expect((await api(s, 'POST', '/api/plugins/agent-comms/enable', {})).status).toBe(409)
    const off = PluginsResponse.parse((await api(s, 'POST', '/api/plugins/safe-mode', { on: false })).json)
    expect([off.safeMode, off.plugins.map((p) => p.state).join()]).toEqual([false, 'active,active,active,active,active,active,active'])
    expect((await api(s, 'POST', '/api/plugins/safe-mode', { on: 'yes' })).status).toBe(400)
  })

  it('shows the crash loop after three boots that never ended cleanly, and not once in safe mode', async () => {
    const now = Date.now()
    await writeFile(join(dir, 'boots.json'), JSON.stringify([now - 200_000, now - 100_000, now - 50_000].map((startedAt) => ({ startedAt }))))
    const s = await start()
    expect(PluginsResponse.parse((await api(s, 'GET', '/api/plugins')).json).crashLoop).toEqual({ count: 3, windowSeconds: 300 })
    await api(s, 'POST', '/api/plugins/safe-mode', { on: true })
    expect(PluginsResponse.parse((await api(s, 'GET', '/api/plugins')).json).crashLoop).toBeUndefined()
  })

  it('MISHU_SAFE_MODE=1 and --safe-mode both ask for safe mode', () => {
    expect(resolveConfig({ MISHU_SAFE_MODE: '1' }, '/h').safeMode).toBe(true)
    expect(resolveConfig({}, '/h', ['--safe-mode']).safeMode).toBe(true)
    expect(resolveConfig({ MISHU_SAFE_MODE: '0' }, '/h', []).safeMode).toBe(false)
  })
})

describe('how the page can restart the server', () => {
  const frame = async (s: MishuServer) => PluginsFrame.parse((await api(s, 'GET', '/api/plugins')).json).server

  it('says a plain server must be restarted by hand and a shell-supervised one can be restarted from the page', async () => {
    expect(await frame(await start())).toMatchObject({ restart: 'manual' })
    await closeServer()
    expect(await frame(await start({ shell: true }))).toMatchObject({ restart: 'shell' })
  })

  it('gives every process its own id, and the same id on the stream and the route', async () => {
    const s = await start()
    const streamed = PluginsFrame.parse(JSON.parse((await readFrames(s, '/api/events', (seen) => seen.some((f) => f.event === 'plugins')))[0]?.data ?? 'null'))
    expect(streamed.server.id).toBe(s.epoch)
    expect((await frame(s)).id).toBe(s.epoch)
  })

  it('reports the start crashes the shell counted only while safe mode is on', async () => {
    const s = await start({ safeMode: true, shell: true, startCrashes: 3 })
    expect(await frame(s)).toMatchObject({ restart: 'shell', startCrashes: 3 })
    await api(s, 'POST', '/api/plugins/safe-mode', { on: false })
    expect((await frame(s)).startCrashes).toBeUndefined()
  })

  it('MISHU_SHELL=1 and MISHU_START_CRASHES set the options, and a bad count is ignored', () => {
    expect(resolveConfig({ MISHU_SHELL: '1', MISHU_START_CRASHES: '3' }, '/h')).toMatchObject({ shell: true, startCrashes: 3 })
    expect(resolveConfig({ MISHU_START_CRASHES: 'x' }, '/h')).toMatchObject({ shell: false, startCrashes: undefined })
  })
})

describe('the hint after a crash during start', () => {
  const hints = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((call) => call[0] === SAFE_MODE_HINT).length

  it('is printed once when three earlier starts never ended, naming both ways in, and not in safe mode or after a clean history', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(SAFE_MODE_HINT).toContain('--safe-mode')
      expect(SAFE_MODE_HINT).toContain('MISHU_SAFE_MODE=1')
      await start()
      expect(hints(spy)).toBe(0)
      await closeServer()
      const now = Date.now()
      await writeFile(join(dir, 'boots.json'), JSON.stringify([now - 200_000, now - 100_000, now - 50_000].map((startedAt) => ({ startedAt }))))
      await start({ safeMode: true })
      expect(hints(spy)).toBe(0)
      await closeServer()
      await writeFile(join(dir, 'boots.json'), JSON.stringify([now - 200_000, now - 100_000, now - 50_000].map((startedAt) => ({ startedAt }))))
      await start()
      expect(hints(spy)).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('the boot log', () => {
  const read = async () => JSON.parse(await readFile(join(dir, 'boots.json'), 'utf8')) as { startedAt: number; endedAt?: number }[]

  it('counts only boots that did not end cleanly and started inside the window', async () => {
    const now = 10_000_000
    await writeFile(
      join(dir, 'boots.json'),
      JSON.stringify([
        { startedAt: now - CRASH_WINDOW_MS - 1 },
        { startedAt: now - 1000 },
        { startedAt: now - 2000, endedAt: now - 1500 },
        { startedAt: now - 3000 },
      ]),
    )
    const log = await BootLog.open(dir, now)
    expect(log.crashLoop).toBeUndefined()
    expect((await read()).map((r) => r.startedAt)).toEqual([now - 1000, now - 2000, now - 3000, now])
  })

  it('reports a loop at the limit and a clean close ends the current boot', async () => {
    const now = 10_000_000
    await writeFile(join(dir, 'boots.json'), JSON.stringify([{ startedAt: now - 3 }, { startedAt: now - 2 }, { startedAt: now - 1 }]))
    const log = await BootLog.open(dir, now)
    expect(log.crashLoop).toEqual({ count: 3, windowSeconds: 300 })
    await log.markClean()
    expect((await read()).at(-1)?.startedAt).toBe(now)
    expect((await read()).at(-1)?.endedAt).toBeGreaterThanOrEqual(now)
  })

  it('a boot that ended cleanly breaks the run, so one good session ends the loop', async () => {
    const now = 10_000_000
    const crashed = (ago: number) => ({ startedAt: now - ago })
    await writeFile(join(dir, 'boots.json'), JSON.stringify([crashed(60), crashed(50), crashed(40), { startedAt: now - 30, endedAt: now - 20 }, crashed(10), crashed(5)]))
    expect((await BootLog.open(dir, now)).crashLoop).toBeUndefined()
  })

  it('a close that never finishes still counts as a clean end, so a restart ordered on a hung server is not a crash', async () => {
    const hangs: BuiltinRegistry = {
      hangs: { description: 'never stops', apply: (ctx) => { ctx.effect(() => () => new Promise<never>(() => undefined)) } },
    }
    const s = await start({}, hangs)
    void s.close()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect((await read()).at(-1)?.endedAt).toBeGreaterThan(0)
    server = null
  })

  it('treats a file it cannot read as no history', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'boots.json'), '{not json')
    expect((await BootLog.open(dir, 1)).crashLoop).toBeUndefined()
    expect(await read()).toEqual([{ startedAt: 1 }])
  })
})

const HANGS_APPLY = fileURLToPath(new URL('../../../packages/plugin-host/test/fixtures/plugins/hangs-apply', import.meta.url))

describe('a retry while the earlier start still hangs', () => {
  const folder = async (): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'mishu-hang-'))
    const plugin = join(root, 'hangs-apply')
    cpSync(HANGS_APPLY, plugin, { recursive: true })
    return plugin
  }
  const starts = async (plugin: string) => (await readFile(join(plugin, 'starts.log'), 'utf8')).trim().split('\n').length

  it('answers 409 hung-attempt without starting anything, and starts a second copy once confirmed', async () => {
    const s = await start({ applyTimeoutMs: 150 })
    const plugin = await folder()
    const added = await api(s, 'POST', '/api/plugins', { path: plugin })
    expect(added.json).toMatchObject({ state: 'failed', hungAttempts: 1, error: { code: 'apply-timeout' } })
    const refused = await api(s, 'POST', '/api/plugins/hangs-apply/retry', {})
    expect(refused.status).toBe(409)
    expect(refused.json).toMatchObject({ error: { code: 'hung-attempt', message: 'an earlier start of hangs-apply never finished and may still hold ports or files; starting it again runs a second copy next to it' } })
    expect(await starts(plugin)).toBe(1)
    const confirmed = await api(s, 'POST', '/api/plugins/hangs-apply/retry', { confirmHung: true })
    expect(confirmed.status).toBe(200)
    expect(confirmed.json).toMatchObject({ hungAttempts: 2 })
    expect(await starts(plugin)).toBe(2)
  })
})
