import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boot, newRoot, removeDir, tempDir, userTexts, waitFor } from './helpers.ts'
import type { Runtime } from './helpers.ts'

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.comms.dispose()
    await runtime.sessions.close()
    await runtime.host.dispose()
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
  await runtime.comms.dispose()
  await runtime.sessions.close()
  await runtime.host.dispose()
}

async function runningWithWaitingMessage(runtime: Runtime): Promise<{ target: string; message: string }> {
  const target = await newRoot(runtime)
  const other = await runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'other' }, { parent: target.id })
  await runtime.sessions.submit(target.id, 'slow')
  await waitFor(() => runtime.sessions.get(target.id)?.status === 'running', 'the target to run')
  const sent = await runtime.comms.sendFromUser(other.id, { to: target.id, message: 'from the other session' })
  if (!sent.ok) throw new Error(sent.text)
  return { target: target.id, message: sent.value.id }
}

const delivered = (runtime: Runtime, id: string): boolean => runtime.comms.messages().find((m) => m.id === id)?.state === 'delivered'

describe('the order of a user message queued while the session runs and a message from another session', () => {
  it('sends the user message first, then the agent message', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)

    await runtime.sessions.submit(target, 'the user says')

    await waitFor(() => delivered(runtime, message), 'the agent message to be delivered')
    const texts = userTexts(runtime.sessions, target)
    expect(texts[0]).toBe('slow')
    expect(texts[1]).toBe('the user says')
    expect(texts[2]).toContain('from the other session')
    expect(texts).toHaveLength(3)
  })

  it('sends the queued user message after Stop, and lets the held agent message follow it', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)
    await runtime.sessions.submit(target, 'the user says')

    await runtime.sessions.cancel(target)

    expect(runtime.comms.messages().find((m) => m.id === message)?.state).toBe('held')
    await waitFor(() => delivered(runtime, message), 'the held agent message to be delivered after the user message')
    const texts = userTexts(runtime.sessions, target)
    expect(texts.slice(0, 2)).toEqual(['slow', 'the user says'])
    expect(texts[2]).toContain('from the other session')
  })

  it('keeps the held agent message held when the queued user message is removed after Stop', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)
    const queued = await runtime.sessions.submit(target, 'changed my mind')
    if (queued.kind !== 'queued') throw new Error('not queued')

    await runtime.sessions.removeQueued(target, queued.message.id)
    await runtime.sessions.cancel(target)

    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(runtime.comms.messages().find((m) => m.id === message)?.state).toBe('held')
    expect(userTexts(runtime.sessions, target)).toEqual(['slow'])
  })

  it('delivers an agent message that waited behind a queued message the user then removed', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)
    const queued = await runtime.sessions.submit(target, 'changed my mind')
    if (queued.kind !== 'queued') throw new Error('not queued')

    await runtime.sessions.removeQueued(target, queued.message.id)

    await waitFor(() => delivered(runtime, message), 'the agent message to be delivered')
    expect(userTexts(runtime.sessions, target)).toHaveLength(2)
  })

  it('settles an agent message that waited behind a queued message which could not start, once the queue is dropped', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)
    await runtime.sessions.submit(target, 'cannot start')
    await crash(runtime)
    const file = join(dir, 'sessions', `${target}.json`)
    const stored = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    await writeFile(file, JSON.stringify({ ...stored, gone: true }))

    const again = await start()

    await waitFor(() => again.comms.messages().find((m) => m.id === message)?.state === 'failed', 'the waiting agent message to be settled')
    expect(again.sessions.get(target)?.unsent).toEqual([])
    expect(again.sessions.events(target).some((e) => e.kind === 'error' && e.message.includes('cannot start'))).toBe(true)
  })
})
