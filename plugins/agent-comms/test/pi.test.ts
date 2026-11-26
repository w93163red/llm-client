import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { boot, childrenOf, lastAssistant, removeDir, tempDir, waitFor } from './helpers.ts'
import type { Runtime } from './helpers.ts'

// Pi sessions run the real Pi SDK through packages/pi-agent, with the scripted model in place of a login.
const FAUX = fileURLToPath(new URL('../../../packages/pi-agent/src/faux-main.ts', import.meta.url))
const COMMS = 'mcp__mishu_agent_comms'

let dir = ''
let work = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir()
  work = join(dir, 'work')
  mkdirSync(join(dir, 'pi'), { recursive: true })
  mkdirSync(work)
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
})

async function start(): Promise<Runtime> {
  const runtime = await boot(dir, {}, { MISHU_PI_AGENT_ENTRY: FAUX, PI_CODING_AGENT_DIR: join(dir, 'pi'), PI_OFFLINE: '1' })
  running.push(runtime)
  return runtime
}

async function say(runtime: Runtime, id: string, text: string): Promise<string> {
  const turn = await runtime.sessions.prompt(id, text)
  const result = await turn.done
  if (result.kind !== 'stopped') throw new Error(`turn failed: ${result.message}`)
  return lastAssistant(runtime.sessions, id)
}

describe('a Pi session in Mishu', () => {
  it('answers pong and ends the turn', async () => {
    const runtime = await start()
    const session = await runtime.sessions.create({ agent: 'pi', cwd: work })

    const reply = await say(runtime, session.id, 'reply with pong')

    expect(reply).toBe('pong')
    expect(runtime.sessions.events(session.id).findLast((e) => e.kind === 'status')).toMatchObject({ status: { state: 'idle', stopReason: 'end_turn' } })
  })

  it('lists the agent-comms tools of Mishu to the model and calls them over HTTP MCP', async () => {
    const runtime = await start()
    const session = await runtime.sessions.create({ agent: 'pi', cwd: work })

    const reply = await say(runtime, session.id, `call-tool ${COMMS}__list_agents {}`)

    const listing = z.object({ you: z.object({ id: z.string() }), agents: z.array(z.object({ id: z.string() })) }).parse(JSON.parse(reply.replace(`tool results:\n${COMMS}__list_agents: `, '')))
    expect(listing.you.id).toBe(session.id)
    expect(listing.agents.map((a) => a.id)).toEqual(['claude', 'codex', 'opencode', 'dsh', 'pi', 'fake'])
  })

  it('hands a task off to another agent through the injected tool, and gets its answer back', async () => {
    const runtime = await start()
    const session = await runtime.sessions.create({ agent: 'pi', cwd: work })

    const reply = await say(runtime, session.id, `call-tool ${COMMS}__handoff {"agent":"fake","prompt":"pong"}`)

    expect(reply).toBe(`tool results:\n${COMMS}__handoff: pong`)
    expect(childrenOf(runtime.sessions, session.id)).toMatchObject([{ agent: 'fake', parent: session.id, title: 'Handoff: pong' }])
    const call = runtime.sessions.events(session.id).find((e) => e.kind === 'tool.start')
    expect(call).toMatchObject({ title: 'mishu_agent_comms - handoff (MCP)', rawInput: { agent: 'fake', prompt: 'pong' } })
  })

  it('asks before a write in the Ask first mode: Allow writes the file, Reject leaves it out and fails the tool', async () => {
    const runtime = await start()
    const session = await runtime.sessions.create({ agent: 'pi', cwd: work, agentMode: 'ask' })
    const answer = async (kind: 'allow_once' | 'reject_once'): Promise<void> => {
      await waitFor(() => runtime.sessions.get(session.id)?.status === 'needs-permission', 'the permission card')
      const request = runtime.sessions.events(session.id).findLast((e) => e.kind === 'permission.request')
      if (request?.kind !== 'permission.request') throw new Error('no permission request')
      expect(request.options.map((o) => o.kind)).toEqual(['allow_once', 'allow_always', 'reject_once'])
      runtime.sessions.answerPermission(session.id, request.requestId, kind)
    }

    const allowed = say(runtime, session.id, 'call-tool write {"path":"yes.txt","content":"written\\n"}')
    await answer('allow_once')
    await allowed
    const rejected = say(runtime, session.id, 'call-tool write {"path":"no.txt","content":"nope\\n"}')
    await answer('reject_once')
    await rejected

    expect(readFileSync(join(work, 'yes.txt'), 'utf8')).toBe('written\n')
    expect(existsSync(join(work, 'no.txt'))).toBe(false)
    const ends = runtime.sessions.events(session.id).filter((e) => e.kind === 'tool.end')
    expect(ends.map((e) => e.ok)).toEqual([true, false])
    expect(runtime.sessions.get(session.id)?.agentMode).toBe('ask')
  })

  it('loads the session after Mishu restarts without repeating what the transcript already holds, and keeps the Ask first mode', async () => {
    const first = await start()
    const session = await first.sessions.create({ agent: 'pi', cwd: work, agentMode: 'ask' })
    const writing = say(first, session.id, 'call-tool write {"path":"a.txt","content":"a"}')
    await waitFor(() => first.sessions.get(session.id)?.status === 'needs-permission', 'the permission card')
    const request = first.sessions.events(session.id).findLast((e) => e.kind === 'permission.request')
    if (request?.kind !== 'permission.request') throw new Error('no permission request')
    first.sessions.answerPermission(session.id, request.requestId, 'allow_once')
    await writing
    const before = first.sessions.events(session.id).filter((e) => e.kind === 'assistant' || e.kind === 'tool.start' || e.kind === 'user').length
    running.splice(running.indexOf(first), 1)
    await first.sessions.close()
    await first.host.dispose()

    const second = await start()
    await second.sessions.load(session.id)
    const after = second.sessions.events(session.id).filter((e) => e.kind === 'assistant' || e.kind === 'tool.start' || e.kind === 'user').length
    const reply = await say(second, session.id, 'say pong')

    expect(after).toBe(before)
    expect(reply).toBe('pong')
    expect(second.sessions.get(session.id)).toMatchObject({ agentMode: 'ask', agent: 'pi' })
    expect(second.sessions.get(session.id)?.configOptions?.find((o) => o.category === 'mode')).toMatchObject({ currentValue: 'ask' })
  })
})
