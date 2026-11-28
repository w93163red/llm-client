import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, chmod, mkdir, open as openFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { AgentRegistry, SessionService } from '@mishu/acp-runtime'
import type { CommsMessage, TranscriptEvent } from '@mishu/protocol'
import { Comms, RECEIVER_GONE } from '../../../../plugins/agent-comms/src/comms.ts'
import { SessionStore } from '../../../../plugins/acp-runtime/src/store.ts'

const RUNS_DIR = join(import.meta.dirname, '../../../../.scratch/formal-comms/prop-runs')
const numRuns = Number(process.env['MISHU_FORMAL_RUNS'] ?? '12')
const seed = process.env['MISHU_FORMAL_SEED'] === undefined ? undefined : Number(process.env['MISHU_FORMAL_SEED'])
const ENV = { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_AGENT_SLOW_CHUNK_MS: '15' }

type Who = 0 | 1 | 2
type Command =
  | { readonly op: 'send'; readonly pair: readonly [Who, Who]; readonly slow?: true }
  | { readonly op: 'busy'; readonly who: Who }
  | { readonly op: 'wait'; readonly ms: number }
  | { readonly op: 'restart'; readonly lostSettles: number; readonly torn: boolean; readonly remove: Who | null }
  | { readonly op: 'reapply'; readonly awaitDispose: boolean }
  | { readonly op: 'breakDisk'; readonly who: Who }
  | { readonly op: 'stop'; readonly who: Who }
  | { readonly op: 'resume'; readonly who: Who }
  | { readonly op: 'queue'; readonly who: Who }
  | { readonly op: 'resumeQueue'; readonly who: Who }

const who = fc.constantFrom<Who>(0, 1, 2)
const commands: fc.Arbitrary<Command[]> = fc.array(
  fc.oneof(
    { arbitrary: fc.record({ op: fc.constant('send' as const), pair: fc.constantFrom<readonly [Who, Who]>([0, 1], [1, 0], [0, 2], [2, 0]) }), weight: 5 },
    { arbitrary: fc.record({ op: fc.constant('busy' as const), who }), weight: 2 },
    { arbitrary: fc.record({ op: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 120 }) }), weight: 3 },
    {
      arbitrary: fc.record({
        op: fc.constant('restart' as const),
        lostSettles: fc.integer({ min: 0, max: 3 }),
        torn: fc.boolean(),
        remove: fc.option(who, { freq: 4 }),
      }),
      weight: 2,
    },
    { arbitrary: fc.record({ op: fc.constant('reapply' as const), awaitDispose: fc.boolean() }), weight: 2 },
    { arbitrary: fc.record({ op: fc.constant('breakDisk' as const), who }), weight: 1 },
    { arbitrary: fc.record({ op: fc.constant('stop' as const), who }), weight: 3 },
    { arbitrary: fc.record({ op: fc.constant('resume' as const), who }), weight: 2 },
    { arbitrary: fc.record({ op: fc.constant('queue' as const), who }), weight: 3 },
    { arbitrary: fc.record({ op: fc.constant('resumeQueue' as const), who }), weight: 2 },
  ),
  { minLength: 3, maxLength: 14 },
)

interface Stack {
  readonly agents: AgentRegistry
  readonly sessions: SessionService
  readonly comms: Comms
  readonly disposing: Promise<void>[]
}

const openComms = (dir: string, sessions: SessionService, agents: AgentRegistry, previous?: Comms) =>
  Comms.open({ sessions, agents, dataDir: dir, onProblem: () => undefined, ...(previous ? { previous } : {}) })

async function open(dir: string): Promise<Stack> {
  const agents = await AgentRegistry.open({ dataDir: dir, env: ENV })
  const store = await SessionStore.open({ dir, onProblem: () => undefined })
  const sessions = new SessionService({ store, agents })
  sessions.resumeQueued()
  return { agents, sessions, comms: await openComms(dir, sessions, agents), disposing: [] }
}

async function reapply(dir: string, stack: Stack, awaitDispose: boolean): Promise<Stack> {
  const disposing = stack.comms.dispose()
  if (awaitDispose) await disposing
  return { ...stack, comms: await openComms(dir, stack.sessions, stack.agents, stack.comms), disposing: [...stack.disposing, disposing] }
}

async function crash({ sessions, comms, disposing }: Stack): Promise<void> {
  await Promise.all([...disposing, comms.dispose()])
  await sessions.close()
}

const eventsPath = (dir: string, id: string) => join(dir, 'sessions', `${id}.events.jsonl`)

const READ_ONLY = 0o444
const READ_WRITE = 0o644

async function breakDisk(dir: string, id: string): Promise<void> {
  const path = eventsPath(dir, id)
  await openFile(path, 'wx', READ_ONLY).then(
    (file) => file.close(),
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      return chmod(path, READ_ONLY)
    },
  )
  await stat(path)
  await expect(access(path, constants.W_OK), `the events file of ${id} refuses writes`).rejects.toThrow()
}

async function repairDisk(dir: string, id: string): Promise<void> {
  await chmod(eventsPath(dir, id), READ_WRITE)
}

const WRITE_FAILED = /^the transcript write failed: /

async function loseSettleRecords(dir: string, count: number, torn: boolean): Promise<void> {
  const path = join(dir, 'comms', 'messages.jsonl')
  const lines = (await readFile(path, 'utf8').catch(() => '')).split('\n').filter((line) => line !== '')
  let cut = 0
  while (cut < count && lines.length > 0 && !/^\{"op":"(?:sent|hold|resume)"/.test(lines.at(-1) ?? '')) {
    lines.pop()
    cut += 1
  }
  await writeFile(path, lines.map((line) => `${line}\n`).join('') + (torn ? '{"op":"delivered","id":"' : ''))
}

const messageText = /\n\n(?:slow )?(m\d+)$/

async function agentReceipts(dir: string): Promise<string[]> {
  const stateDir = join(dir, 'fake-agent')
  const texts: string[] = []
  for (const name of (await readdir(stateDir).catch(() => [])).filter((entry) => entry.endsWith('.json'))) {
    const stored = JSON.parse(await readFile(join(stateDir, name), 'utf8')) as { updates: { sessionUpdate: string; content?: { text?: string } }[] }
    for (const update of stored.updates) {
      const match = update.sessionUpdate === 'user_message_chunk' ? messageText.exec(update.content?.text ?? '') : null
      if (match?.[1]) texts.push(match[1])
    }
  }
  return texts
}

const userEvents = (events: readonly TranscriptEvent[]) => events.flatMap((e) => (e.kind === 'user' ? [e] : []))

const commsEventCount = (sessions: SessionService, id: string) => userEvents(sessions.events(id)).filter((e) => e.commsId !== undefined).length

async function untilNoCommsWritePending({ sessions, comms }: Stack, id: string): Promise<void> {
  const deadline = Date.now() + 5_000
  const pending = () => comms.messages().some((m) => m.to === id && m.state === 'queued' && sessions.commsWrite(id, m.id).kind === 'pending')
  while (pending() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
}

async function stopTurn(stack: Stack, id: string, held: Map<string, number>): Promise<void> {
  await untilNoCommsWritePending(stack, id)
  const before = stack.sessions.lastSeq(id)
  await stack.sessions.cancel(id)
  const closed = stack.sessions.events(id).some((e) => e.seq > before && e.kind === 'status' && e.status.state === 'idle' && e.status.stopReason === 'cancelled')
  if (closed) held.set(id, commsEventCount(stack.sessions, id))
}

async function userPrompt(stack: Stack, id: string, text: string, held: Map<string, number>): Promise<void> {
  await stack.sessions.prompt(id, text).then(
    (turn) => {
      held.delete(id)
      void turn.done
    },
    () => undefined,
  )
}

interface QueuedUserMessage {
  readonly session: string
  readonly text: string
  readonly waiting: readonly string[]
}

async function resumeQueue(stack: Stack, id: string, held: Map<string, number>): Promise<void> {
  await stack.sessions.resumeQueue(id).then(
    () => {
      held.delete(id)
    },
    () => undefined,
  )
}

async function queueUserMessage(stack: Stack, id: string, text: string, held: Map<string, number>, queuedUser: QueuedUserMessage[]): Promise<void> {
  await untilNoCommsWritePending(stack, id)
  const waiting = stack.comms
    .messages()
    .filter((m) => m.to === id && (m.state === 'queued' || m.state === 'blocked' || m.state === 'held') && stack.sessions.commsWrite(id, m.id).kind === 'none')
    .map((m) => m.id)
  const outcome = await stack.sessions.submit(id, text, undefined, 'queue').catch(() => undefined)
  if (outcome === undefined) return
  if (outcome.kind === 'started') {
    held.delete(id)
    void outcome.turn.done
    return
  }
  queuedUser.push({ session: id, text, waiting })
}

const REGRESSIONS: Command[][] = [
  [
    { op: 'busy', who: 1 },
    { op: 'send', pair: [0, 1] },
    { op: 'queue', who: 1 },
    { op: 'wait', ms: 60 },
  ],
  [
    { op: 'busy', who: 2 },
    { op: 'send', pair: [0, 2] },
    { op: 'queue', who: 2 },
    { op: 'stop', who: 2 },
    { op: 'restart', lostSettles: 1, torn: false, remove: null },
    { op: 'queue', who: 2 },
    { op: 'resumeQueue', who: 2 },
  ],
  [
    { op: 'busy', who: 1 },
    { op: 'send', pair: [0, 1] },
    { op: 'queue', who: 1 },
    { op: 'stop', who: 1 },
    { op: 'queue', who: 1 },
    { op: 'wait', ms: 60 },
    { op: 'resumeQueue', who: 1 },
  ],
  [
    { op: 'send', pair: [0, 2] },
    { op: 'send', pair: [0, 1] },
    { op: 'busy', who: 2 },
    { op: 'reapply', awaitDispose: true },
    { op: 'breakDisk', who: 2 },
  ],
  [
    { op: 'breakDisk', who: 2 },
    { op: 'breakDisk', who: 2 },
    { op: 'restart', lostSettles: 0, torn: false, remove: null },
    { op: 'send', pair: [2, 0] },
    { op: 'send', pair: [0, 1] },
    { op: 'reapply', awaitDispose: false },
  ],
  [
    { op: 'send', pair: [0, 1], slow: true },
    { op: 'reapply', awaitDispose: false },
    { op: 'wait', ms: 40 },
  ],
  [
    { op: 'breakDisk', who: 0 },
    { op: 'send', pair: [0, 1] },
    { op: 'reapply', awaitDispose: false },
    { op: 'send', pair: [0, 1] },
    { op: 'wait', ms: 6 },
    { op: 'reapply', awaitDispose: false },
  ],
  [
    { op: 'breakDisk', who: 0 },
    { op: 'send', pair: [2, 0] },
    { op: 'reapply', awaitDispose: false },
    { op: 'send', pair: [0, 1] },
    { op: 'wait', ms: 0 },
    { op: 'reapply', awaitDispose: false },
  ],
  [
    { op: 'busy', who: 1 },
    { op: 'stop', who: 1 },
    { op: 'send', pair: [0, 1] },
    { op: 'wait', ms: 80 },
    { op: 'restart', lostSettles: 1, torn: true, remove: null },
    { op: 'wait', ms: 80 },
    { op: 'resume', who: 1 },
  ],
  [
    { op: 'busy', who: 2 },
    { op: 'stop', who: 2 },
    { op: 'send', pair: [0, 2] },
    { op: 'reapply', awaitDispose: false },
    { op: 'wait', ms: 80 },
    { op: 'send', pair: [0, 2] },
    { op: 'restart', lostSettles: 3, torn: false, remove: null },
    { op: 'wait', ms: 80 },
  ],
]

function checkUserQueue(sessions: SessionService, queuedUser: readonly QueuedUserMessage[], removed: ReadonlySet<string>, broken: ReadonlySet<string>, final: boolean): void {
  for (const { session, text, waiting } of queuedUser) {
    if (removed.has(session) || broken.has(session)) continue
    const users = userEvents(sessions.events(session))
    const sent = users.filter((e) => e.text === text)
    expect(sent.length, `UserQueueNeverDuplicated: ${text} is in ${session} at most once`).toBeLessThanOrEqual(1)
    if (final) expect(sent.length, `UserQueueNeverLost: ${text} reached ${session}`).toBe(1)
    const at = users.findIndex((e) => e.text === text)
    for (const id of waiting) {
      const other = users.findIndex((e) => e.commsId === id)
      if (at >= 0 && other >= 0) expect(at, `UserQueueFirst: ${text} ran before the message ${id} that was already waiting for ${session}`).toBeLessThan(other)
    }
    if (final) expect(sessions.get(session)?.unsent ?? [], `the queue of ${session} is empty at the end`).toEqual([])
  }
}

async function checkPromises(dir: string, { sessions, comms }: Stack, removed: ReadonlySet<string>, broken: ReadonlySet<string>, held: ReadonlyMap<string, number>, final: boolean, queuedUser: readonly QueuedUserMessage[]): Promise<void> {
  checkUserQueue(sessions, queuedUser, removed, broken, final)
  const receipts = await agentReceipts(dir)
  const messages = comms.messages()
  const byId = new Map(messages.map((m) => [m.id, m]))
  expect(receipts.length, `NeverDeliveredTwice: the agent got each message at most once (${receipts.join(',')})`).toBe(new Set(receipts).size)
  for (const session of sessions.list()) {
    const users = userEvents(sessions.events(session.id))
    const texts = users.flatMap((e) => messageText.exec(e.text)?.[1] ?? [])
    expect(texts.length, `NeverDuplicated: session ${session.id} holds each message once (${texts.join(',')})`).toBe(new Set(texts).size)
    const ids = users.flatMap((e) => (e.commsId === undefined ? [] : [e.commsId]))
    for (const id of ids) {
      const message = byId.get(id)
      const failedWrite = message?.state === 'failed' && WRITE_FAILED.test(message.reason ?? '') && broken.has(session.id)
      const stillWriting = message?.state === 'queued' && sessions.commsWrite(session.id, id).kind === 'pending'
      expect(failedWrite || stillWriting || message?.state === 'delivered', `a message in ${session.id}'s transcript is delivered, still being written, or failed because its write failed (${message?.state ?? 'unknown'})`).toBe(true)
    }
    const sentHere = messages.filter((m) => m.to === session.id && ids.includes(m.id)).map((m) => m.id)
    expect(ids, `OldestFirst: ${session.id} received its messages in send order`).toEqual(sentHere)
  }
  for (const [id, frozen] of held) {
    if (removed.has(id)) continue
    expect(commsEventCount(sessions, id), `HeldIsNeverDelivered: nothing was delivered to ${id} while a hold is on it`).toBe(frozen)
    for (const message of messages.filter((m) => m.to === id)) {
      if (message.state === 'queued' || message.state === 'blocked') expect.fail(`HeldWhileHold: message ${message.id} to ${id} is ${message.state} while a hold is on ${id}`)
    }
  }
  for (const message of messages) {
    if (message.state === 'failed') {
      const gone = message.reason === RECEIVER_GONE && removed.has(message.to)
      const writeFailed = WRITE_FAILED.test(message.reason ?? '') && broken.has(message.to)
      expect(gone || writeFailed, `NeverLost: message ${message.id} failed only because its receiver is gone or its transcript write failed (${message.reason ?? ''})`).toBe(true)
    }
    if (message.state === 'delivered' && !removed.has(message.to)) {
      expect(userEvents(sessions.events(message.to)).filter((e) => e.commsId === message.id), `delivered message ${message.id} is in the transcript once`).toHaveLength(1)
    }
    if (final) expect(['delivered', 'failed'], `EveryMessageSettles: ${message.id} is ${message.state}`).toContain(message.state)
  }
}

async function settle(stack: Stack, held: Map<string, number>, removed: ReadonlySet<string>): Promise<void> {
  for (const { id, queuePaused } of stack.sessions.list()) if (queuePaused === true && !removed.has(id)) await resumeQueue(stack, id, held)
  for (const id of [...held.keys()]) {
    if (removed.has(id)) held.delete(id)
    else await userPrompt(stack, id, 'resume', held)
  }
  const deadline = Date.now() + 20_000
  const busy = (m: CommsMessage) => m.state === 'queued' || m.state === 'blocked' || m.state === 'held'
  while (stack.comms.messages().some(busy) || stack.sessions.list().some((s) => s.status === 'running' || s.unsent.length > 0)) {
    if (Date.now() > deadline) throw new Error(`messages still waiting: ${JSON.stringify(stack.comms.messages().filter(busy))}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  await stack.comms.dispose()
}

it('NeverDuplicated, NeverDeliveredTwice, OldestFirst, NeverLost and EveryMessageSettles hold on the real queue across crashes, restarts, re-applies, failed transcript writes and deleted receivers', async () => {
  await mkdir(RUNS_DIR, { recursive: true })
  await fc.assert(
    fc.asyncProperty(commands, async (script) => {
      const dir = join(RUNS_DIR, randomUUID())
      let stack = await open(dir)
      const removed = new Set<string>()
      const broken = new Set<string>()
      const breaking = new Set<string>()
      const held = new Map<string, number>()
      const queuedUser: QueuedUserMessage[] = []
      let queuedCount = 0
      try {
        const root = await stack.sessions.create({ agent: 'fake', cwd: '/work', title: 'root' })
        const a = await stack.sessions.create({ agent: 'fake', cwd: '/work', title: 'a' }, { parent: root.id })
        const b = await stack.sessions.create({ agent: 'fake', cwd: '/work', title: 'b' }, { parent: root.id })
        const ids = [root.id, a.id, b.id] as const
        let sent = 0
        for (const command of script) {
          if (command.op === 'send') {
            const [from, to] = command.pair.map((i) => ids[i])
            if (from === undefined || to === undefined || removed.has(from) || removed.has(to)) continue
            const message = `${command.slow ? 'slow ' : ''}m${String(sent)}`
            const outcome = sent++ % 2 === 1 ? await stack.comms.sendFromUser(from, { to, message }) : await stack.comms.sendMessage(from, { to, message })
            expect(outcome.ok, outcome.ok ? '' : outcome.text).toBe(true)
          }
          if (command.op === 'busy') {
            const id = ids[command.who]
            if (removed.has(id)) continue
            await userPrompt(stack, id, 'slow', held)
          }
          if (command.op === 'queue' && !removed.has(ids[command.who])) await queueUserMessage(stack, ids[command.who], `uq${String(queuedCount++)}`, held, queuedUser)
          if (command.op === 'resumeQueue' && !removed.has(ids[command.who])) await resumeQueue(stack, ids[command.who], held)
          if (command.op === 'stop' && !removed.has(ids[command.who])) await stopTurn(stack, ids[command.who], held)
          if (command.op === 'resume' && !removed.has(ids[command.who])) await userPrompt(stack, ids[command.who], 'resume', held)
          if (command.op === 'wait') {
            await new Promise((resolve) => setTimeout(resolve, command.ms))
            await checkPromises(dir, stack, removed, broken, held, false, queuedUser)
          }
          if (command.op === 'breakDisk' && !removed.has(ids[command.who])) {
            broken.add(ids[command.who])
            breaking.add(ids[command.who])
            await breakDisk(dir, ids[command.who])
          }
          if (command.op === 'reapply') {
            stack = await reapply(dir, stack, command.awaitDispose)
            await checkPromises(dir, stack, removed, broken, held, false, queuedUser)
          }
          if (command.op !== 'restart') continue
          await crash(stack)
          for (const id of breaking) await repairDisk(dir, id)
          breaking.clear()
          await loseSettleRecords(dir, command.lostSettles, command.torn)
          if (command.remove !== null) {
            const id = ids[command.remove]
            removed.add(id)
            await rm(join(dir, 'sessions', `${id}.json`), { force: true })
          }
          stack = await open(dir)
          await checkPromises(dir, stack, removed, broken, held, false, queuedUser)
        }
        await crash(stack)
        for (const id of breaking) await repairDisk(dir, id)
        stack = await open(dir)
        await checkPromises(dir, stack, removed, broken, held, false, queuedUser)
        await settle(stack, held, removed)
        await checkPromises(dir, stack, removed, broken, held, true, queuedUser)
      } finally {
        await crash(stack)
        await rm(dir, { recursive: true, force: true })
      }
    }),
    { numRuns: numRuns + REGRESSIONS.length, examples: REGRESSIONS.map((script) => [script]), ...(seed === undefined ? {} : { seed }) },
  )
}, 600_000)
