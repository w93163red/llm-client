import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionId } from '@mishu/protocol'
import { McpServerRegistry, McpServersService } from '../src/index.ts'
import type { McpSessionInfo } from '../src/index.ts'
import { boot, removeDir, tempDir } from './helpers.ts'

let dir = ''
beforeEach(async () => {
  dir = await tempDir('mishu-mcp-')
})
afterEach(async () => {
  await removeDir(dir)
})

describe('McpServerRegistry', () => {
  it('collects the servers of every source and drops a source when its remover runs', () => {
    const registry = new McpServerRegistry()
    const info: McpSessionInfo = { id: SessionId.parse('s1'), agent: 'fake' }
    const stop = registry.add(() => [{ type: 'http', name: 'a', url: 'http://127.0.0.1:1/a', headers: [] }])
    registry.add((session) => [{ type: 'http', name: `b-${session.id}`, url: 'http://127.0.0.1:1/b', headers: [] }])

    expect(registry.forSession(info).map((s) => ('name' in s ? s.name : ''))).toEqual(['a', 'b-s1'])
    stop()
    expect(registry.forSession(info).map((s) => ('name' in s ? s.name : ''))).toEqual(['b-s1'])
  })
})

describe('injection into sessions', () => {
  it('passes the contributed servers to session/new, with the new session id and parent', async () => {
    const { host, sessions } = await boot(dir)
    const seen: McpSessionInfo[] = []
    host.service(McpServersService)?.add((info) => {
      seen.push(info)
      return [{ type: 'http', name: 'probe', url: 'http://127.0.0.1:1/probe', headers: [] }]
    })
    const parent = await sessions.create({ agent: 'fake', cwd: '/work' })
    const child = await sessions.create({ agent: 'fake', cwd: '/work' }, { parent: parent.id })

    expect(seen).toEqual([
      { id: parent.id, agent: 'fake' },
      { id: child.id, agent: 'fake', parent: parent.id },
    ])
    expect(sessions.get(child.id)?.parent).toBe(parent.id)
    const turn = await sessions.prompt(parent.id, 'call ping {}')
    await turn.done
    const reply = sessions.events(parent.id).findLast((e) => e.kind === 'assistant')
    expect(reply?.kind === 'assistant' ? reply.text : '').toMatch(/^tool ping failed: /)
    await sessions.close()
    await host.dispose()
  })

  it('leaves out a server whose transport the agent did not declare, which the fake agent would refuse', async () => {
    const { host, sessions } = await boot(dir)
    host.service(McpServersService)?.add(() => [{ type: 'sse', name: 'legacy', url: 'http://127.0.0.1:1/sse', headers: [] }])
    const session = await sessions.create({ agent: 'fake', cwd: '/work' })

    const turn = await sessions.prompt(session.id, 'call ping {}')
    await turn.done

    expect(sessions.events(session.id).findLast((e) => e.kind === 'assistant')).toMatchObject({ text: 'no MCP server was injected, cannot call ping' })
    await sessions.close()
    await host.dispose()
  })
})

describe('status listeners', () => {
  it('report each change of live status once, in order, until removed', async () => {
    const { host, sessions } = await boot(dir)
    const seen: string[] = []
    const stop = sessions.onStatus((_id, status) => {
      seen.push(status)
    })
    const session = await sessions.create({ agent: 'fake', cwd: '/work' })
    const turn = await sessions.prompt(session.id, 'pong')
    await turn.done
    stop()
    const turn2 = await sessions.prompt(session.id, 'pong')
    await turn2.done

    expect(seen).toEqual(['idle', 'running', 'idle'])
    await sessions.close()
    await host.dispose()
  })
})
