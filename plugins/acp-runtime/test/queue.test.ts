import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import { AttachmentsService, SessionError } from '../src/index.ts'
import { boot, distinctPng, removeDir, tempDir, waitFor } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

let dir = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-queue-')
})
afterEach(async () => {
  for (const runtime of running.splice(0)) {
    await runtime.sessions.close()
    await runtime.host.dispose()
  }
  await removeDir(dir)
})

async function start(): Promise<Runtime> {
  const runtime = await boot(dir, { MISHU_FAKE_NO_STEERING: '1' })
  running.push(runtime)
  return runtime
}

async function stop(runtime: Runtime): Promise<void> {
  running.splice(running.indexOf(runtime), 1)
  await runtime.sessions.close()
  await runtime.host.dispose()
}

const userTexts = (events: readonly TranscriptEvent[]): string[] => events.flatMap((e) => (e.kind === 'user' ? [e.text] : []))
const statusStates = (events: readonly TranscriptEvent[]): string[] => events.flatMap((e) => (e.kind === 'status' ? [e.status.state] : []))
const settled = (runtime: Runtime, id: string, turns: number): boolean => statusStates(runtime.sessions.events(id)).filter((s) => s === 'idle').length >= turns && runtime.sessions.get(id)?.status === 'idle'

async function running1(runtime: Runtime): Promise<string> {
  const { id } = await runtime.sessions.create({ agent: 'fake', cwd: '/work' })
  await runtime.sessions.submit(id, 'slow')
  await waitFor(() => runtime.sessions.get(id)?.status === 'running', 'the first turn to run')
  return id
}

describe('sending while a turn runs to an agent that cannot take input mid-turn', () => {
  it('starts a turn at once when the session is idle', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: '/work' })

    const outcome = await runtime.sessions.submit(id, 'pong')

    expect(outcome.kind).toBe('started')
    expect(runtime.sessions.get(id)?.unsent).toEqual([])
  })

  it('queues the message, shows it in the session, and sends it after the turn ends', async () => {
    const runtime = await start()
    const id = await running1(runtime)

    const outcome = await runtime.sessions.submit(id, 'pong')

    expect(outcome).toMatchObject({ kind: 'queued', message: { text: 'pong' } })
    expect(runtime.sessions.get(id)?.unsent).toMatchObject([{ text: 'pong' }])
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow'])
    await waitFor(() => settled(runtime, id, 2), 'the queued turn to finish')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'pong'])
    expect(runtime.sessions.get(id)?.unsent).toEqual([])
    expect(runtime.sessions.events(id).findLast((e) => e.kind === 'assistant')).toMatchObject({ text: 'pong' })
  })

  it('has written the message to the session file by the time submit answers', async () => {
    const runtime = await start()
    const id = await running1(runtime)

    await runtime.sessions.submit(id, 'on disk now')

    const onDisk = JSON.parse(await readFile(join(dir, 'sessions', `${id}.json`), 'utf8')) as { unsent: { text: string }[] }
    expect(onDisk.unsent.map((m) => m.text)).toEqual(['on disk now'])
  })

  it('sends several queued messages one turn each, oldest first', async () => {
    const runtime = await start()
    const id = await running1(runtime)

    await runtime.sessions.submit(id, 'first')
    await runtime.sessions.submit(id, 'second')
    await runtime.sessions.submit(id, 'third')

    await waitFor(() => settled(runtime, id, 4), 'all turns to finish')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'first', 'second', 'third'])
  })

  it('lets the user edit a queued message before it is sent, and sends the edited text', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    const { message } = (await runtime.sessions.submit(id, 'draft')) as { message: { id: string } }

    const edited = await runtime.sessions.editQueued(id, message.id, 'final')

    expect(edited.text).toBe('final')
    expect(runtime.sessions.get(id)?.unsent).toMatchObject([{ id: message.id, text: 'final' }])
    await waitFor(() => settled(runtime, id, 2), 'the queued turn to finish')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'final'])
  })

  it('lets the user remove a queued message, and never sends it', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    const { message } = (await runtime.sessions.submit(id, 'oops')) as { message: { id: string } }
    await runtime.sessions.submit(id, 'keep')

    await runtime.sessions.removeQueued(id, message.id)

    expect(runtime.sessions.get(id)?.unsent).toMatchObject([{ text: 'keep' }])
    await waitFor(() => settled(runtime, id, 2), 'the remaining turn to finish')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'keep'])
  })

  it('answers an edit or a removal of a message that is gone with the reason', async () => {
    const runtime = await start()
    const id = await running1(runtime)

    await expect(runtime.sessions.editQueued(id, 'nope', 'x')).rejects.toEqual(new SessionError('not-found', 'that message is no longer queued: it was already sent or removed'))
    await expect(runtime.sessions.removeQueued(id, 'nope')).rejects.toMatchObject({ code: 'not-found' })
    const { message } = (await runtime.sessions.submit(id, 'text')) as { message: { id: string } }
    await expect(runtime.sessions.editQueued(id, message.id, '  ')).rejects.toMatchObject({ code: 'bad-request' })
  })

  it('pauses the queue at Stop: nothing starts, the queue stays listed as paused, and resuming sends it', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    await runtime.sessions.submit(id, 'after stop')

    await runtime.sessions.cancel(id)

    expect(runtime.sessions.get(id)).toMatchObject({ queuePaused: true, unsent: [{ text: 'after stop' }] })
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(runtime.sessions.get(id)?.status).toBe('idle')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow'])

    await runtime.sessions.resumeQueue(id)

    await waitFor(() => userTexts(runtime.sessions.events(id)).includes('after stop'), 'the queued message to start')
    await waitFor(() => settled(runtime, id, 2), 'its turn to finish')
    expect(runtime.sessions.get(id)).toMatchObject({ unsent: [], queuePaused: false })
    expect(runtime.sessions.events(id).filter((e) => e.kind === 'status' && e.status.state === 'idle').map((e) => (e.kind === 'status' && e.status.state === 'idle' ? e.status.stopReason : ''))).toEqual(['cancelled', 'end_turn'])
  })

  it('sends a message typed while the queue is paused first, and leaves the queue paused', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    await runtime.sessions.submit(id, 'older')
    await runtime.sessions.cancel(id)

    const typed = await runtime.sessions.submit(id, 'typed after stop')

    expect(typed.kind).toBe('started')
    await waitFor(() => settled(runtime, id, 2), 'the typed message to finish')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'typed after stop'])
    expect(runtime.sessions.get(id)).toMatchObject({ queuePaused: true, unsent: [{ text: 'older' }] })
  })

  it('adds a message sent while a turn runs to a paused queue without starting anything at the end of the turn', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    await runtime.sessions.submit(id, 'older')
    await runtime.sessions.cancel(id)
    await runtime.sessions.submit(id, 'slow again')
    await waitFor(() => runtime.sessions.get(id)?.status === 'running', 'the new turn to run')

    const queued = await runtime.sessions.submit(id, 'newer')

    expect(queued.kind).toBe('queued')
    await waitFor(() => settled(runtime, id, 2), 'the new turn to end')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(runtime.sessions.get(id)?.unsent.map((m) => m.text)).toEqual(['older', 'newer'])
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'slow again'])
  })

  it('clears the pause when the last queued message is removed, and refuses to resume an empty queue', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    const { message } = (await runtime.sessions.submit(id, 'only one')) as { message: { id: string } }
    await runtime.sessions.cancel(id)
    expect(runtime.sessions.get(id)?.queuePaused).toBe(true)

    await runtime.sessions.removeQueued(id, message.id)

    expect(runtime.sessions.get(id)).toMatchObject({ unsent: [], queuePaused: false })
    await expect(runtime.sessions.resumeQueue(id)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('survives a restart: nothing is sent while the server shuts down, the file keeps the queue, and the restarted server sends it', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    await runtime.sessions.submit(id, 'before restart')
    await runtime.sessions.submit(id, 'second')

    await stop(runtime)

    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow'])
    const onDisk = JSON.parse(await readFile(join(dir, 'sessions', `${id}.json`), 'utf8')) as { unsent: { text: string }[] }
    expect(onDisk.unsent.map((m) => m.text)).toEqual(['before restart', 'second'])
    const again = await start()
    await waitFor(() => userTexts(again.sessions.events(id)).includes('second'), 'the restarted server to send the queue')
    expect(userTexts(again.sessions.events(id))).toEqual(['slow', 'before restart', 'second'])
    expect(again.sessions.get(id)?.unsent).toEqual([])
  })

  it('keeps a paused queue paused across a restart, and sends it once the user resumes', async () => {
    const runtime = await start()
    const id = await running1(runtime)
    await runtime.sessions.submit(id, 'held across restart')
    await runtime.sessions.cancel(id)
    await stop(runtime)

    const again = await start()

    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(again.sessions.get(id)).toMatchObject({ queuePaused: true, unsent: [{ text: 'held across restart' }] })
    expect(userTexts(again.sessions.events(id))).toEqual(['slow'])
    await again.sessions.resumeQueue(id)
    await waitFor(() => userTexts(again.sessions.events(id)).includes('held across restart'), 'the resumed queue to send')
  })

  it('reports a queued message that cannot start as an error in the transcript, with its text, and goes on', async () => {
    const runtime = await start()
    const attachments = runtime.host.service(AttachmentsService)
    if (!attachments) throw new Error('no attachments service')
    const id = await running1(runtime)
    const image = attachments.put(distinctPng(1), 'image/png')
    await runtime.sessions.submit(id, 'with a picture', { images: [image.id], files: [], mentions: [] })
    await runtime.sessions.submit(id, 'plain')
    attachments.remove([image.id])

    await waitFor(() => settled(runtime, id, 2), 'the plain message to run')

    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'plain'])
    const problem = runtime.sessions.events(id).find((e) => e.kind === 'error')
    expect(problem).toMatchObject({ source: 'app' })
    expect(problem?.kind === 'error' ? problem.message : '').toContain('It said: with a picture')
    expect(runtime.sessions.get(id)?.unsent).toEqual([])
  })

  it('keeps a message with an attachment, and sends the attachment with it', async () => {
    const runtime = await start()
    const attachments = runtime.host.service(AttachmentsService)
    if (!attachments) throw new Error('no attachments service')
    const id = await running1(runtime)
    const image = attachments.put(distinctPng(2), 'image/png')

    await runtime.sessions.submit(id, 'look', { images: [image.id], files: [], mentions: [] })

    expect(runtime.sessions.get(id)?.unsent).toMatchObject([{ text: 'look', images: [{ id: image.id }] }])
    await waitFor(() => settled(runtime, id, 2), 'the turn to finish')
    expect(runtime.sessions.events(id).findLast((e) => e.kind === 'user')).toMatchObject({ text: 'look', images: [{ id: image.id }] })
  })

  it('leaves the paused queue with the source session when the user rewinds it, and the branch starts with an empty queue', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd: '/work' })
    await (await runtime.sessions.prompt(id, 'pong')).done
    const first = runtime.sessions.events(id).find((e) => e.kind === 'user')
    await runtime.sessions.submit(id, 'ignore-stop 3000')
    await waitFor(() => runtime.sessions.get(id)?.status === 'running', 'the stubborn turn to run')
    await runtime.sessions.submit(id, 'queued for the source')
    await runtime.sessions.cancel(id)

    const branched = await runtime.sessions.branch(id, { userId: first?.kind === 'user' ? first.id : '', action: 'rewind', files: 'keep' })

    expect(branched.session.unsent).toEqual([])
    expect(runtime.sessions.get(id)).toMatchObject({ queuePaused: true, unsent: [{ text: 'queued for the source' }] })
    expect(runtime.sessions.get(branched.session.id)?.queuePaused).toBeUndefined()
    await runtime.sessions.resumeQueue(id)
    await waitFor(() => userTexts(runtime.sessions.events(id)).includes('queued for the source'), 'the source to send its queued message', 15_000)
    expect(userTexts(runtime.sessions.events(branched.session.id))).not.toContain('queued for the source')
    expect(runtime.sessions.get(branched.session.id)?.unsent).toEqual([])
  }, 30_000)
})
