import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acpRuntime, SessionsService } from '@mishu/acp-runtime'
import { PluginHost } from '@mishu/plugin-host'
import { terminals, TerminalsService } from '../src/index.ts'

let dir = ''
let host: PluginHost

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'mishu-terminal-plugin-')))
  const env = { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_TERMINAL_SHELL: '/bin/sh' }
  host = new PluginHost({ builtins: { 'acp-runtime': acpRuntime({ dataDir: dir, env }), terminal: terminals({ env }) } })
  await host.boot()
})
afterEach(async () => {
  await host.service(TerminalsService)?.dispose()
  await host.service(SessionsService)?.close()
  await host.dispose()
  await rm(dir, { recursive: true, force: true })
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('terminal plugin', () => {
  it('kills the shells of a session when the runtime removes the session', async () => {
    const sessions = host.service(SessionsService)
    const service = host.service(TerminalsService)
    if (!sessions || !service) throw new Error('the plugins did not start')
    const { id } = await sessions.create({ agent: 'fake', cwd: dir })
    const kept = await sessions.create({ agent: 'fake', cwd: dir })
    const info = service.create(id, { cols: 80, rows: 24 })
    const other = service.create(kept.id, { cols: 80, rows: 24 })

    await sessions.delete(id)

    const deadline = Date.now() + 5000
    while (alive(info.pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(alive(info.pid)).toBe(false)
    expect(alive(other.pid)).toBe(true)
  })

  it('runs the shell named by MISHU_TERMINAL_SHELL in the session folder', async () => {
    const sessions = host.service(SessionsService)
    const service = host.service(TerminalsService)
    if (!sessions || !service) throw new Error('the plugins did not start')
    const { id } = await sessions.create({ agent: 'fake', cwd: dir })

    expect(service.create(id, { cols: 80, rows: 24 })).toMatchObject({ shell: '/bin/sh', cwd: dir })
  })
})
