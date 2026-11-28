import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttachmentsService } from '@mishu/acp-runtime'
import { distinctPng } from '../../acp-runtime/test/helpers.ts'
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

async function start(env: NodeJS.ProcessEnv = {}): Promise<Runtime> {
  const runtime = await boot(dir, {}, { MISHU_FAKE_NO_STEERING: '1', ...env })
  running.push(runtime)
  return runtime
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

  it('holds the user queue at Stop, keeps the agent message held behind it, and after Resume sends the user message first and then the agent message', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)
    await runtime.sessions.submit(target, 'the user says')

    await runtime.sessions.cancel(target)

    expect(runtime.comms.messages().find((m) => m.id === message)?.state).toBe('held')
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(userTexts(runtime.sessions, target)).toEqual(['slow'])
    expect(runtime.comms.messages().find((m) => m.id === message)?.state).toBe('held')

    await runtime.sessions.resumeQueue(target)

    await waitFor(() => delivered(runtime, message), 'the held agent message to be delivered after the user message')
    const texts = userTexts(runtime.sessions, target)
    expect(texts.slice(0, 2)).toEqual(['slow', 'the user says'])
    expect(texts[2]).toContain('from the other session')
  })

  it('does not let a message the user types after Stop release the agent message while the user queue is still paused', async () => {
    const runtime = await start()
    const { target, message } = await runningWithWaitingMessage(runtime)
    await runtime.sessions.submit(target, 'paused one')
    await runtime.sessions.cancel(target)

    await runtime.sessions.submit(target, 'pong')

    await waitFor(() => userTexts(runtime.sessions, target).includes('pong'), 'the typed message to start')
    await waitFor(() => runtime.sessions.get(target)?.status === 'idle', 'the typed turn to end')
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(delivered(runtime, message)).toBe(false)
    expect(userTexts(runtime.sessions, target)).toEqual(['slow', 'pong'])
    await runtime.sessions.resumeQueue(target)
    await waitFor(() => delivered(runtime, message), 'the agent message after the resume')
    expect(userTexts(runtime.sessions, target).slice(0, 3)).toEqual(['slow', 'pong', 'paused one'])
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

  it('delivers an agent message that waited behind a queued message which could not start, once that message is dropped', async () => {
    const runtime = await start()
    const attachments = runtime.host.service(AttachmentsService)
    if (!attachments) throw new Error('no attachments service')
    const { target, message } = await runningWithWaitingMessage(runtime)
    const image = attachments.put(distinctPng(7), 'image/png')
    await runtime.sessions.submit(target, 'with a picture', { images: [image.id], files: [], mentions: [] })
    attachments.remove([image.id])

    await waitFor(() => delivered(runtime, message), 'the agent message to be delivered after the drop')

    expect(runtime.sessions.get(target)?.unsent).toEqual([])
    expect(userTexts(runtime.sessions, target).map((t) => t.slice(0, 7))).toEqual(['slow', expect.stringContaining('Message') as string])
    expect(runtime.sessions.events(target).some((e) => e.kind === 'error' && e.message.includes('with a picture'))).toBe(true)
  })

  it('does not offer an agent message to the receiver while a user message is queued for it', async () => {
    const runtime = await start({ MISHU_FAKE_AGENT_SLOW_CHUNK_MS: '800' })
    const { target } = await runningWithWaitingMessage(runtime)
    const offers = vi.spyOn(runtime.sessions, 'promptIfIdle')
    let offersWhenUserTurnStarted: number | undefined
    runtime.sessions.subscribe(target, (events) => {
      if (events.some((e) => e.kind === 'user' && e.text === 'user first')) offersWhenUserTurnStarted ??= offers.mock.calls.filter(([id]) => id === target).length
    })

    const outcome = await runtime.sessions.submit(target, 'user first')

    expect(outcome.kind).toBe('queued')
    await waitFor(() => offersWhenUserTurnStarted !== undefined, 'the user message to start', 20_000)
    expect(offersWhenUserTurnStarted).toBe(0)
  }, 30_000)

  it('lets a user message go straight to a running agent that takes input mid-turn, and still delivers the waiting agent message when the turn ends', async () => {
    const runtime = await start({ MISHU_FAKE_NO_STEERING: '0' })
    const { target, message } = await runningWithWaitingMessage(runtime)

    const outcome = await runtime.sessions.submit(target, 'user now')

    expect(outcome.kind).toBe('steered')
    expect(runtime.sessions.get(target)?.unsent).toEqual([])
    expect(runtime.comms.messages().find((m) => m.id === message)?.state).not.toBe('delivered')
    await waitFor(() => delivered(runtime, message), 'the agent message to be delivered after the turn')
    const texts = userTexts(runtime.sessions, target)
    expect(texts[0]).toBe('slow')
    expect(texts[1]).toBe('user now')
    expect(texts[2]).toContain('from the other session')
    expect(texts).toHaveLength(3)
  })
})
