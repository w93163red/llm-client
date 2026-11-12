import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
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
  | { readonly op: 'send'; readonly pair: readonly [Who, Who] }
  | { readonly op: 'busy'; readonly who: Who }
  | { readonly op: 'wait'; readonly ms: number }
  | { readonly op: 'restart'; readonly lostSettles: number; readonly torn: boolean; readonly remove: Who | null }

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
  ),
  { minLength: 3, maxLength: 14 },
)

interface Stack {
  readonly sessions: SessionService
  readonly comms: Comms
}

async function open(dir: string): Promise<Stack> {
  const agents = await AgentRegistry.open({ dataDir: dir, env: ENV })
  const store = await SessionStore.open({ dir, onProblem: () => undefined })
  const sessions = new SessionService({ store, agents })
  const comms = await Comms.open({ sessions, agents, dataDir: dir, onProblem: () => undefined })
  return { sessions, comms }
}

async function crash({ sessions, comms }: Stack): Promise<void> {
  await comms.dispose()
  await sessions.close()
}

// A crash can lose the settle records that were still queued for the log, never an acknowledged `sent`.
async function loseSettleRecords(dir: string, count: number, torn: boolean): Promise<void> {
  const path = join(dir, 'comms', 'messages.jsonl')
  const lines = (await readFile(path, 'utf8').catch(() => '')).split('\n').filter((line) => line !== '')
  let cut = 0
  while (cut < count && lines.length > 0 && !(lines.at(-1) ?? '').startsWith('{"op":"sent"')) {
    lines.pop()
    cut += 1
  }
  await writeFile(path, lines.map((line) => `${line}\n`).join('') + (torn ? '{"op":"delivered","id":"' : ''))
}

const messageText = /\n\n(m\d+)$/

async function agentReceipts(dir: string): Promise<string[]> {
  const stateDir = join(dir, 'fake-agent')
  const texts: string[] = []
  for (const name of await readdir(stateDir).catch(() => [])) {
    const stored = JSON.parse(await readFile(join(stateDir, name), 'utf8')) as { updates: { sessionUpdate: string; content?: { text?: string } }[] }
    for (const update of stored.updates) {
      const match = update.sessionUpdate === 'user_message_chunk' ? messageText.exec(update.content?.text ?? '') : null
      if (match?.[1]) texts.push(match[1])
    }
  }
  return texts
}

const userEvents = (events: readonly TranscriptEvent[]) => events.flatMap((e) => (e.kind === 'user' ? [e] : []))

async function checkPromises(dir: string, { sessions, comms }: Stack, removed: ReadonlySet<string>, final: boolean): Promise<void> {
  const messages = comms.messages()
  const byId = new Map(messages.map((m) => [m.id, m]))
  const receipts = await agentReceipts(dir)
  expect(receipts.length, `NeverDeliveredTwice: the agent got each message at most once (${receipts.join(',')})`).toBe(new Set(receipts).size)
  for (const session of sessions.list()) {
    const users = userEvents(sessions.events(session.id))
    const texts = users.flatMap((e) => messageText.exec(e.text)?.[1] ?? [])
    expect(texts.length, `NeverDuplicated: session ${session.id} holds each message once (${texts.join(',')})`).toBe(new Set(texts).size)
    const ids = users.flatMap((e) => (e.commsId === undefined ? [] : [e.commsId]))
    for (const id of ids) expect(byId.get(id)?.state, `a message in ${session.id}'s transcript is delivered`).toBe('delivered')
    const sentHere = messages.filter((m) => m.to === session.id && ids.includes(m.id)).map((m) => m.id)
    expect(ids, `OldestFirst: ${session.id} received its messages in send order`).toEqual(sentHere)
  }
  for (const message of messages) {
    if (message.state === 'failed') {
      expect(message.reason, `NeverLost: message ${message.id} failed only because its receiver is gone`).toBe(RECEIVER_GONE)
      expect(removed.has(message.to)).toBe(true)
    }
    if (message.state === 'delivered' && !removed.has(message.to)) {
      expect(userEvents(sessions.events(message.to)).filter((e) => e.commsId === message.id), `delivered message ${message.id} is in the transcript once`).toHaveLength(1)
    }
    if (final) expect(['delivered', 'failed'], `EveryMessageSettles: ${message.id} is ${message.state}`).toContain(message.state)
  }
}

async function settle(stack: Stack): Promise<void> {
  const deadline = Date.now() + 20_000
  const busy = (m: CommsMessage) => m.state === 'queued' || m.state === 'blocked'
  while (stack.comms.messages().some(busy) || stack.sessions.list().some((s) => s.status === 'running')) {
    if (Date.now() > deadline) throw new Error(`messages still waiting: ${JSON.stringify(stack.comms.messages().filter(busy))}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  await stack.comms.flush()
}

it('NeverDuplicated, NeverDeliveredTwice, OldestFirst, NeverLost and EveryMessageSettles hold on the real queue across crashes, restarts and deleted receivers', async () => {
  await mkdir(RUNS_DIR, { recursive: true })
  await fc.assert(
    fc.asyncProperty(commands, async (script) => {
      const dir = join(RUNS_DIR, randomUUID())
      let stack = await open(dir)
      const removed = new Set<string>()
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
            const outcome = await stack.comms.sendMessage(from, { to, message: `m${String(sent++)}` })
            expect(outcome.ok, outcome.text).toBe(true)
          }
          if (command.op === 'busy') {
            const id = ids[command.who]
            if (removed.has(id)) continue
            await stack.sessions.prompt(id, 'slow').then(
              (turn) => void turn.done,
              () => undefined,
            )
          }
          if (command.op === 'wait') await new Promise((resolve) => setTimeout(resolve, command.ms))
          if (command.op !== 'restart') continue
          await crash(stack)
          await loseSettleRecords(dir, command.lostSettles, command.torn)
          if (command.remove !== null) {
            const id = ids[command.remove]
            removed.add(id)
            await rm(join(dir, 'sessions', `${id}.json`), { force: true })
          }
          stack = await open(dir)
          await checkPromises(dir, stack, removed, false)
        }
        await crash(stack)
        stack = await open(dir)
        await checkPromises(dir, stack, removed, false)
        await settle(stack)
        await checkPromises(dir, stack, removed, true)
      } finally {
        await crash(stack)
        await rm(dir, { recursive: true, force: true })
      }
    }),
    { numRuns, ...(seed === undefined ? {} : { seed }) },
  )
}, 600_000)
