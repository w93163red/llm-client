import { methods } from '@agentclientprotocol/sdk'
import { FAKE_AGENT_ENTRY } from '@mishu/acp-fake-agent'
import { Session } from '@mishu/protocol'
import type { AgentRegistryEntry, TranscriptEvent } from '@mishu/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Adapter } from '../src/adapter.ts'
import { startSideTurn } from '../src/side-turn.ts'
import type { SideTurn } from '../src/side-turn.ts'
import { boot, kinds, removeDir, tempDir } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-side-')
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
})

async function start(env: NodeJS.ProcessEnv = {}): Promise<Runtime> {
  const runtime = await boot(dir, env)
  running.push(runtime)
  return runtime
}

describe('observing every session', () => {
  it('hands each appended batch to the observer with the session id, until it unsubscribes', async () => {
    const { sessions } = await start()
    const seen: { id: string; kinds: string[] }[] = []
    const stop = sessions.observe((id, events) => seen.push({ id, kinds: kinds(events) }))
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })

    await (await sessions.prompt(id, 'pong')).done
    stop()
    await (await sessions.prompt(id, 'pong')).done

    expect(seen[0]).toEqual({ id, kinds: ['user', 'status'] })
    expect(seen.flatMap((s) => s.kinds)).toEqual(['user', 'status', 'assistant.delta', 'assistant.delta', 'usage', 'assistant', 'status'])
  })

  it('reports the session as idle by the time the observer sees the idle status', async () => {
    const { sessions } = await start()
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    const statuses: (string | undefined)[] = []
    sessions.observe((sessionId, events) => {
      if (events.some((e) => e.kind === 'status' && e.status.state === 'idle')) statuses.push(sessions.get(sessionId)?.status)
    })

    await (await sessions.prompt(id, 'pong')).done

    expect(statuses).toEqual(['idle'])
  })

  it('shows the display text in the transcript while the agent gets the real text', async () => {
    const { sessions } = await start()
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    await (await sessions.prompt(id, 'pong', 'Quiet note')).done
    const user = sessions.events(id).find((e) => e.kind === 'user')
    expect(user).toMatchObject({ text: 'Quiet note' })
    expect(sessions.events(id).find((e) => e.kind === 'assistant')).toMatchObject({ text: 'pong' })
  })

  it('marks the user row with the origin of the prompt, and leaves ordinary prompts unmarked', async () => {
    const { sessions } = await start()
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    await (await sessions.prompt(id, 'pong')).done
    await (await sessions.prompt(id, 'pong', 'Skill review (automatic)', 'skill-review')).done
    const users = sessions.events(id).flatMap((e) => (e.kind === 'user' ? [{ text: e.text, origin: e.origin }] : []))
    expect(users).toEqual([{ text: 'pong', origin: undefined }, { text: 'Skill review (automatic)', origin: 'skill-review' }])
  })
})

describe('side turns', () => {
  const assistantText = (events: readonly TranscriptEvent[]) => events.flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))

  it('runs a forked turn that leaves the session transcript untouched', async () => {
    const { sessions } = await start({ MISHU_FAKE_FORK: '1' })
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    await (await sessions.prompt(id, 'pong')).done
    const before = sessions.events(id).length

    const side = await sessions.sideTurn(id, { prompt: 'pong', mode: 'fork' })
    const result = await side.done

    expect(side.forked).toBe(true)
    expect(result).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
    expect(assistantText(side.events)).toEqual(['pong'])
    expect(sessions.events(id)).toHaveLength(before)
  })

  it('runs a fresh session when asked, and refuses to fork when the agent cannot', async () => {
    const { sessions } = await start({ MISHU_FAKE_FORK: '0' })
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })

    const fresh = await sessions.sideTurn(id, { prompt: 'pong', mode: 'fresh' })
    await fresh.done
    expect(fresh.forked).toBe(false)
    expect(assistantText(fresh.events)).toEqual(['pong'])
    await expect(sessions.sideTurn(id, { prompt: 'pong', mode: 'fork' })).rejects.toThrow('fake does not support session/fork')
  })

  it('cancels as a no-op once the agent is gone, so a late cancel is not an unhandled rejection', async () => {
    const { sessions } = await start({ MISHU_FAKE_FORK: '1' })
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    const side = await sessions.sideTurn(id, { prompt: 'slow', mode: 'fork' })

    await sessions.close()

    await expect(side.cancel()).resolves.toBeUndefined()
    await side.done
  })

  describe('cancelling on a live agent', () => {
    const entry: AgentRegistryEntry = { id: 'fake', command: process.execPath, args: [FAKE_AGENT_ENTRY], envDropPatterns: [], strictMode: { via: 'agent-config' } }

    const live: { adapter: Adapter; side: SideTurn }[] = []

    afterEach(async () => {
      vi.restoreAllMocks()
      for (const { adapter, side } of live.splice(0)) {
        await side.cancel()
        await side.done
        await adapter.close()
      }
    })

    async function liveSideTurn() {
      const adapter = await Adapter.start(entry, { ...process.env, MISHU_FAKE_FORK: '1' })
      const { sessionId } = await adapter.agent.request(methods.agent.session.new, { cwd: '/work', mcpServers: [] })
      const now = new Date(0).toISOString()
      const session = Session.parse({
        id: 'ses_1', agent: 'fake', agentSessionId: sessionId, owner: 'me', cwd: '/work', extraDirs: [], appMode: 'agent', config: {},
        title: '', titleLocked: false, started: true, unseen: false, unsent: [], gone: false, archivedAt: null, createdAt: now, updatedAt: now,
      })
      const side = await startSideTurn(adapter, session, { prompt: 'slow', mode: 'fork' }, () => 0)
      live.push({ adapter, side })
      return { adapter, side, sessionId }
    }

    it('rejects with an error that is not about the agent being gone', async () => {
      const { adapter, side } = await liveSideTurn()
      vi.spyOn(adapter.agent, 'notify').mockRejectedValue(new Error('agent rejected the cancel'))

      await expect(side.cancel()).rejects.toThrow('agent rejected the cancel')
    })

    it('ignores a cancel sent the moment a request fails because the agent crashed', async () => {
      const { adapter, side, sessionId } = await liveSideTurn()

      await expect(adapter.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text: 'crash' }] })).rejects.toThrow('ACP connection closed')

      await expect(side.cancel()).resolves.toBeUndefined()
    })

    it('ignores a cancel sent after the agent has exited', async () => {
      const { adapter, side } = await liveSideTurn()
      await adapter.close()

      await expect(side.cancel()).resolves.toBeUndefined()
    })
  })

  it('answers permission requests with the decision callback', async () => {
    const { sessions } = await start()
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })

    const allowed = await sessions.sideTurn(id, { prompt: 'edit', mode: 'fresh', decide: () => 'allow_once' })
    await allowed.done
    const rejected = await sessions.sideTurn(id, { prompt: 'edit', mode: 'fresh' })
    await rejected.done

    expect(assistantText(allowed.events)).toEqual(['Edited notes.txt'])
    expect(assistantText(rejected.events)).toEqual(['Left notes.txt alone'])
  })
})
