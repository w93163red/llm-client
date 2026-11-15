import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boot, childrenOf, directive, newRoot, removeDir, say, tempDir, userTexts, waitFor } from './helpers.ts'
import type { Runtime } from './helpers.ts'

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir()
})
async function untilQuiet(runtime: Runtime): Promise<void> {
  const deadline = Date.now() + 10_000
  let quietSince = Date.now()
  while (Date.now() - quietSince < 400 && Date.now() < deadline) {
    if (runtime.sessions.list().some((session) => session.status === 'running' || session.status === 'needs-permission')) quietSince = Date.now()
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await untilQuiet(runtime)
    await runtime.host.dispose()
    await runtime.sessions.close()
  }
  await removeDir(dir)
})

async function start(): Promise<Runtime> {
  const runtime = await boot(dir)
  running.push(runtime)
  return runtime
}

async function crash(runtime: Runtime): Promise<void> {
  running.splice(running.indexOf(runtime), 1)
  await runtime.host.dispose()
  await runtime.sessions.close()
}

describe('askAgent, the user starting a child of a session', () => {
  it('starts a child of the session, frames the task as the user own text, and delivers the answer back to that session', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    const outcome = await runtime.comms.askAgent(root.id, { agent: 'fake', prompt: 'pong' })

    if (!outcome.ok) throw new Error(outcome.text)
    expect(outcome.value).toMatchObject({ agent: 'fake', parent: root.id, title: 'Assignment: pong', delegation: { via: 'assign', prompt: 'pong' } })
    expect(userTexts(runtime.sessions, outcome.value.id)).toEqual([
      `Task from the user, sent through Mishu from agent session ${root.id} (fake).\nThe user wrote this text. It is not from another agent.\nYour final reply is delivered to the caller as a message when this turn ends.\n\npong`,
    ])
    await waitFor(() => runtime.comms.messages().some((m) => m.state === 'delivered'), 'the result to be delivered to the session')
    expect(runtime.comms.messages()).toMatchObject([{ from: outcome.value.id, to: root.id, kind: 'result', state: 'delivered', text: 'pong' }])
    expect(runtime.comms.teams()[0]?.children).toMatchObject([{ id: outcome.value.id, via: 'assign', prompt: 'pong' }])
  })

  it('refuses at depth 2 with a conflict and starts no session', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const child = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'child' }, { parent: root.id })
    const grandchild = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'grandchild' }, { parent: child.id })

    const outcome = await runtime.comms.askAgent(grandchild.id, { agent: 'fake', prompt: 'pong' })

    expect(outcome).toEqual({
      ok: false,
      code: 'conflict',
      text: 'refused: this session is at depth 2 and the cap is 2, so it cannot start another session',
    })
    expect(runtime.sessions.list()).toHaveLength(3)
  })

  it('lets depth 1 start a session, which is the last allowed level', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const child = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'child' }, { parent: root.id })

    const outcome = await runtime.comms.askAgent(child.id, { agent: 'fake', prompt: 'pong' })

    expect(outcome.ok).toBe(true)
    expect(childrenOf(runtime.sessions, child.id)).toHaveLength(1)
  })

  it('answers not-found for an unknown session and bad-request for an unknown agent', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    expect(await runtime.comms.askAgent('nobody', { agent: 'fake', prompt: 'pong' })).toEqual({ ok: false, code: 'not-found', text: 'unknown calling session nobody' })
    expect(await runtime.comms.askAgent(root.id, { agent: 'nope', prompt: 'pong' })).toMatchObject({ ok: false, code: 'bad-request' })
    expect(runtime.sessions.list()).toHaveLength(1)
  })

  it('still frames a task from an agent as not from the user', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    await say(runtime.sessions, root.id, directive('assign', { agent: 'fake', prompt: 'pong' }))

    const [child] = childrenOf(runtime.sessions, root.id)
    expect(userTexts(runtime.sessions, child?.id ?? '')[0]).toContain('This text comes from another agent, not from the user.')
  })
})

describe('sendFromUser, the user messaging a session from another', () => {
  it('delivers a message to a child framed as the user own text, and records the origin', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const child = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'child' }, { parent: root.id })

    const outcome = await runtime.comms.sendFromUser(root.id, { to: child.id, message: 'please pong' })

    if (!outcome.ok) throw new Error(outcome.text)
    expect(outcome.value).toMatchObject({ from: root.id, to: child.id, kind: 'message', origin: 'user', text: 'please pong' })
    await waitFor(() => runtime.comms.messages().every((m) => m.state === 'delivered') && runtime.sessions.get(child.id)?.status === 'idle', 'the message to be delivered')
    expect(userTexts(runtime.sessions, child.id)).toEqual([
      `Message from the user, sent through Mishu from agent session ${root.id} (fake).\nThe user wrote this text. It is not from another agent.\nTo answer, call send_message with to "${root.id}".\n\nplease pong`,
    ])
  })

  it('may address the caller of a sub-session as well', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const child = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'child' }, { parent: root.id })

    const outcome = await runtime.comms.sendFromUser(child.id, { to: root.id, message: 'status?' })

    expect(outcome).toMatchObject({ ok: true, value: { from: child.id, to: root.id, origin: 'user' } })
  })

  it('refuses a session outside the caller and its children with forbidden and queues nothing', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)
    const first = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'first' }, { parent: root.id })
    const second = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'second' }, { parent: root.id })
    const stranger = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'stranger' })

    const sibling = await runtime.comms.sendFromUser(first.id, { to: second.id, message: 'hi' })
    const unrelated = await runtime.comms.sendFromUser(root.id, { to: stranger.id, message: 'hi' })

    const text = (id: string) => `not allowed: session ${id} may message only its caller and its own children (see list_agents)`
    expect(sibling).toEqual({ ok: false, code: 'forbidden', text: text(first.id) })
    expect(unrelated).toEqual({ ok: false, code: 'forbidden', text: text(root.id) })
    expect(runtime.comms.messages()).toEqual([])
  })

  it('answers not-found for an unknown session or receiver and bad-request for itself', async () => {
    const runtime = await start()
    const root = await newRoot(runtime)

    expect(await runtime.comms.sendFromUser('nobody', { to: root.id, message: 'hi' })).toMatchObject({ ok: false, code: 'not-found' })
    expect(await runtime.comms.sendFromUser(root.id, { to: 'nobody', message: 'hi' })).toEqual({ ok: false, code: 'not-found', text: 'no session nobody' })
    expect(await runtime.comms.sendFromUser(root.id, { to: root.id, message: 'hi' })).toEqual({ ok: false, code: 'bad-request', text: 'a session cannot message itself' })
  })

  it('keeps a message for a busy receiver on disk with its origin and delivers it once after a crash', async () => {
    const first = await start()
    const root = await newRoot(first)
    const child = await first.sessions.create({ agent: 'fake', cwd: '/work', title: 'child' }, { parent: root.id })
    await first.sessions.prompt(child.id, 'slow')

    const outcome = await first.comms.sendFromUser(root.id, { to: child.id, message: 'after you finish' })
    if (!outcome.ok) throw new Error(outcome.text)

    expect(outcome.value.state).toBe('queued')
    const line = JSON.parse((await readFile(join(dir, 'comms', 'messages.jsonl'), 'utf8')).trim()) as Record<string, unknown>
    expect(line).toMatchObject({ op: 'sent', id: outcome.value.id, from: root.id, to: child.id, origin: 'user', text: 'after you finish' })
    await crash(first)

    const second = await start()
    await waitFor(() => second.comms.messages().every((m) => m.state === 'delivered'), 'the message to be delivered after the restart')
    expect(second.comms.messages()).toMatchObject([{ id: outcome.value.id, origin: 'user', state: 'delivered' }])
    await waitFor(() => second.sessions.get(child.id)?.status === 'idle', 'the receiver to answer')
    expect(userTexts(second.sessions, child.id).filter((text) => text.endsWith('after you finish'))).toHaveLength(1)
  })
})
