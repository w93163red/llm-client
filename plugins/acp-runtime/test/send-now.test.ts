import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@mishu/protocol'
import { boot, removeDir, tempDir, waitFor } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

let dir = ''
let cwd = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-send-now-')
  cwd = join(dir, 'work')
  await mkdir(cwd)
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

const userTexts = (events: readonly TranscriptEvent[]): string[] => events.flatMap((e) => (e.kind === 'user' ? [e.text] : []))
const idleCount = (events: readonly TranscriptEvent[]): number => events.filter((e) => e.kind === 'status' && e.status.state === 'idle').length
const finished = (runtime: Runtime, id: string, turns: number): boolean => idleCount(runtime.sessions.events(id)) >= turns && runtime.sessions.get(id)?.status === 'idle'
const said = (events: readonly TranscriptEvent[], text: string): boolean =>
  events
    .flatMap((e) => (e.kind === 'assistant.delta' ? [e.text] : []))
    .join('')
    .includes(text)

async function runningSession(runtime: Runtime, agent: 'fake' | 'opencode' = 'fake'): Promise<string> {
  const { id } = await runtime.sessions.create({ agent, cwd })
  await runtime.sessions.submit(id, 'slow')
  await waitFor(() => said(runtime.sessions.events(id), 'part 1'), 'the agent to start answering')
  return id
}

describe('sending to an agent that takes input mid-turn', () => {
  it('shows the message as a user message at once, delivers it to the running turn, and queues nothing', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'look at the tests')

    expect(outcome.kind).toBe('steered')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'look at the tests'])
    expect(runtime.sessions.get(id)).toMatchObject({ unsent: [], status: 'running', steerable: true })
    if (outcome.kind === 'steered') await outcome.delivered
    await waitFor(() => said(runtime.sessions.events(id), 'steered: look at the tests'), 'the agent to read the message')
    expect(runtime.sessions.get(id)?.status).toBe('running')
    await waitFor(() => finished(runtime, id, 1), 'the one turn to end')
    expect(idleCount(runtime.sessions.events(id))).toBe(1)
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'look at the tests'])
  })

  it('closes the agent message that was streaming before the user message, so the agent words that follow land below it', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'between')
    if (outcome.kind === 'steered') await outcome.delivered

    const events = runtime.sessions.events(id)
    const sentAt = events.findIndex((e) => e.kind === 'user' && e.text === 'between')
    const closedAt = events.findIndex((e) => e.kind === 'assistant' && e.text.startsWith('part 1'))
    expect(closedAt).toBeGreaterThan(-1)
    expect(closedAt).toBeLessThan(sentAt)
  })

  it('takes a file snapshot for the message like for any message the user sends, before the agent reads it', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'snapshot me')
    if (outcome.kind === 'steered') await outcome.delivered
    await waitFor(() => said(runtime.sessions.events(id), 'steered: snapshot me'), 'the agent to read the message')

    const events = runtime.sessions.events(id)
    const sent = events.findLast((e) => e.kind === 'user')
    const sentId = sent?.kind === 'user' ? sent.id : 'missing'
    const checkpoint = events.find((e) => e.kind === 'checkpoint' && e.userId === sentId)
    expect(checkpoint).toBeDefined()
    expect(checkpoint?.kind === 'checkpoint' ? checkpoint.snapshot : null).not.toBeNull()
    expect(events.findIndex((e) => e.kind === 'checkpoint' && e.userId === sentId)).toBeLessThan(events.findIndex((e) => e.kind === 'assistant.delta' && e.text.startsWith('steered')))
  })

  it('queues the message instead when the caller asks for the queue', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'later please', undefined, 'queue')

    expect(outcome).toMatchObject({ kind: 'queued', message: { text: 'later please' } })
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow'])
    await waitFor(() => finished(runtime, id, 2), 'the queued turn to run')
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'later please'])
  })

  it('starts a turn when the session is idle, as before', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd })

    expect((await runtime.sessions.submit(id, 'pong')).kind).toBe('started')
  })

  it('does not touch a paused queue: the message goes to the running turn and the older ones stay paused', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)
    await runtime.sessions.submit(id, 'older', undefined, 'queue')
    await runtime.sessions.cancel(id)
    await runtime.sessions.submit(id, 'slow again')
    await waitFor(() => runtime.sessions.get(id)?.status === 'running', 'the new turn to run')

    const outcome = await runtime.sessions.submit(id, 'now')

    expect(outcome.kind).toBe('steered')
    await waitFor(() => finished(runtime, id, 2), 'the new turn to end')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(runtime.sessions.get(id)).toMatchObject({ queuePaused: true, unsent: [{ text: 'older' }] })
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow', 'slow again', 'now'])
  })

  it('takes the message while the agent waits for a permission', async () => {
    const runtime = await start()
    const { id } = await runtime.sessions.create({ agent: 'fake', cwd })
    await runtime.sessions.submit(id, 'edit notes')
    await waitFor(() => runtime.sessions.get(id)?.status === 'needs-permission', 'the permission request')

    const outcome = await runtime.sessions.submit(id, 'while you wait')

    expect(outcome.kind).toBe('steered')
    expect(runtime.sessions.get(id)).toMatchObject({ unsent: [], status: 'needs-permission' })
    await runtime.sessions.cancel(id)
  })

  it('says in the transcript that the agent refused the message, quotes it, and goes on with the turn', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'refuse-steer now')
    if (outcome.kind === 'steered') await outcome.delivered

    const problem = runtime.sessions.events(id).find((e) => e.kind === 'error')
    expect(problem).toMatchObject({ source: 'app' })
    expect(problem?.kind === 'error' ? problem.message : '').toContain('Your message did not reach the agent')
    expect(problem?.kind === 'error' ? problem.message : '').toContain('It said: refuse-steer now')
    expect(runtime.sessions.get(id)?.status).toBe('running')
    await waitFor(() => finished(runtime, id, 1), 'the turn to end')
  })

  it('does not deliver a message that was sent just before Stop, and says so', async () => {
    const runtime = await start()
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'too late')
    await runtime.sessions.cancel(id)
    if (outcome.kind === 'steered') await outcome.delivered

    const problem = runtime.sessions.events(id).find((e) => e.kind === 'error')
    expect(problem?.kind === 'error' ? problem.message : '').toContain('the turn was stopped first')
    expect(said(runtime.sessions.events(id), 'steered: too late')).toBe(false)
  })

  it('runs the message as a turn of its own, without a second user message, when the agent says its turn had just ended', async () => {
    const runtime = await start({ MISHU_FAKE_STEER_ANSWERS_IDLE: '1' })
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'pong')
    if (outcome.kind === 'steered') await outcome.delivered

    await waitFor(() => finished(runtime, id, 2), 'the second turn to end')
    const events = runtime.sessions.events(id)
    expect(userTexts(events)).toEqual(['slow', 'pong'])
    expect(events.filter((e) => e.kind === 'checkpoint')).toHaveLength(2)
    expect(said(events, 'pong')).toBe(true)
    expect(events.some((e) => e.kind === 'error')).toBe(false)
  })
})

describe('sending to an agent that cannot take input mid-turn', () => {
  it('is not steerable and queues the message, as before', async () => {
    const runtime = await start({ MISHU_FAKE_NO_STEERING: '1' })
    const id = await runningSession(runtime)

    const outcome = await runtime.sessions.submit(id, 'wait for me')

    expect(outcome.kind).toBe('queued')
    expect(runtime.sessions.get(id)?.steerable).toBeUndefined()
    expect(userTexts(runtime.sessions.events(id))).toEqual(['slow'])
  })
})
