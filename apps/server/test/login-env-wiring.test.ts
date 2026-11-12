import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentsResponse, SessionView } from '@mishu/protocol'
import { WebSocket } from 'ws'
import { resolveLoginEnv } from '../src/login-env.ts'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let home = ''
let cwd = ''
let server: MishuServer | undefined
const opened: WebSocket[] = []

beforeEach(async () => {
  dir = await tempDir()
  home = await realpath(await mkdtemp(join(tmpdir(), 'mishu-login-home-')))
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'mishu-login-cwd-')))
  const bin = join(home, 'fakebin')
  await mkdir(bin)
  for (const name of ['mishu-fake-tool', 'opencode']) {
    await writeFile(join(bin, name), '#!/bin/sh\necho fake\n')
    await chmod(join(bin, name), 0o755)
  }
  await writeFile(join(home, '.zprofile'), 'export PATH="$HOME/fakebin:$PATH"\nexport FROM_ZPROFILE=zprofile-value\n')
})
afterEach(async () => {
  for (const ws of opened.splice(0)) ws.terminate()
  await server?.close()
  await removeDir(dir)
  await rm(home, { recursive: true, force: true })
  await rm(cwd, { recursive: true, force: true })
})

const TOOL_PROBE = 'printf "[%s]<%s>" "$(command -v mishu-fake-tool)" "$FROM_ZPROFILE"'

const finderEnv = (): NodeJS.ProcessEnv => ({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, MISHU_DEV_FAKE_AGENT: '1', MISHU_TERMINAL_SHELL: '/bin/sh', MISHU_EXTRA_PATH_DIRS: '/nonexistent' })

async function loginEnv(): Promise<NodeJS.ProcessEnv> {
  return (await resolveLoginEnv(finderEnv(), { shell: '/bin/zsh' })).env
}

async function agentToolSays(command: string): Promise<string> {
  const created = SessionView.parse((await api(server as MishuServer, 'POST', '/api/sessions', { agent: 'fake', cwd })).json)
  await api(server as MishuServer, 'POST', `/api/sessions/${created.id}/prompt`, { text: `run-shell ${command}` })
  const isReply = (data: string | undefined): boolean => data?.includes('"kind":"assistant",') === true && data.includes('shell exit')
  const frames = await readFrames(server as MishuServer, `/api/sessions/${created.id}/events`, (f) => f.some((x) => isReply(x.data)))
  return frames.find((frame) => isReply(frame.data))?.data ?? ''
}

describe('the login shell environment reaches what Mishu starts', () => {
  it('lets an agent tool find a command that only the login PATH holds', async () => {
    server = await startServer(dir, { env: await loginEnv() })

    expect(await agentToolSays(TOOL_PROBE)).toContain(`shell exit 0: [${join(home, 'fakebin', 'mishu-fake-tool')}]<zprofile-value>`)
  })

  it('does not, when the server started with the Finder environment', async () => {
    server = await startServer(dir, { env: finderEnv() })

    expect(await agentToolSays(TOOL_PROBE)).toContain('shell exit 0: []<>')
  })

  it('lets the registry find an agent command that only the login PATH holds', async () => {
    server = await startServer(dir, { env: { ...(await loginEnv()), MISHU_AGENTS_DIR: join(dir, 'agents'), MISHU_NPM_CLI: '/nonexistent', MISHU_CACHE_DIR: join(dir, 'cache') } })

    const agents = AgentsResponse.parse((await api(server, 'GET', '/api/agents')).json).agents
    expect(agents.find((agent) => agent.id === 'opencode')?.installed).toBe(true)
  })

  it('reports that agent as missing with the Finder environment', async () => {
    server = await startServer(dir, { env: { ...finderEnv(), MISHU_AGENTS_DIR: join(dir, 'agents'), MISHU_NPM_CLI: '/nonexistent', MISHU_CACHE_DIR: join(dir, 'cache') } })

    const agents = AgentsResponse.parse((await api(server, 'GET', '/api/agents')).json).agents
    expect(agents.find((agent) => agent.id === 'opencode')?.installed).toBe(false)
  })

  it('starts a terminal whose shell has the login PATH and the variables from .zprofile', async () => {
    server = await startServer(dir, { env: await loginEnv() })
    const created = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd })).json)
    const terminal = (await api(server, 'POST', `/api/sessions/${created.id}/terminals`, { cols: 90, rows: 20 })).json as { id: string }
    const ticket = ((await api(server, 'POST', `/api/terminals/${terminal.id}/ticket`)).json as { ticket: string }).ticket
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/terminals/${terminal.id}/connect?ticket=${ticket}`)
    opened.push(ws)
    let text = ''
    ws.on('message', (data, isBinary) => {
      if (isBinary) text += (data as Buffer).toString('utf8')
    })
    await new Promise<void>((resolve) => ws.once('open', () => { resolve() }))
    ws.send(Buffer.from('command -v mishu-fake-tool; echo "Z=$FROM_ZPROFILE"; echo "H=$HOME"\r'))

    await waitFor(() => Promise.resolve(text.includes(`H=${home}`)), 'the shell to answer')
    expect(text).toContain(join(home, 'fakebin', 'mishu-fake-tool'))
    expect(text).toContain('Z=zprofile-value')
    expect(text).toContain(`H=${home}`)
  })
})
