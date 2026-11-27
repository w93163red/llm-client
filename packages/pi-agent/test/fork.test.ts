import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { methods, RequestError } from '@agentclientprotocol/sdk'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPiAgent } from '../src/agent.ts'
import type { PiAgent } from '../src/agent.ts'
import { scriptedProvider } from '../src/faux.ts'
import { createSdkHost } from '../src/sdk.ts'
import { connect } from './harness.ts'
import type { Harness } from './harness.ts'

const PROVIDER_ENV = /API_KEY|_TOKEN$|^AWS_|^GOOGLE_|^AZURE_|^PI_CODING_AGENT_SESSION_DIR$|^PI_CODING_AGENT_DIR$|^PI_OFFLINE$/

let root: string
let sessionDir: string
let work: string
let saved: [string, string | undefined][] = []
const agents: PiAgent[] = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mishu-pi-fork-'))
  sessionDir = join(root, 'sessions')
  work = join(root, 'work')
  mkdirSync(join(root, 'agent'))
  mkdirSync(work)
  saved = Object.entries(process.env).filter(([name]) => PROVIDER_ENV.test(name))
  for (const [name] of saved) Reflect.deleteProperty(process.env, name)
  process.env['PI_CODING_AGENT_DIR'] = join(root, 'agent')
  process.env['PI_CODING_AGENT_SESSION_DIR'] = sessionDir
  process.env['PI_OFFLINE'] = '1'
})

afterEach(async () => {
  await Promise.all(agents.splice(0).map((agent) => agent.close()))
  rmSync(root, { recursive: true, force: true })
  for (const name of ['PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR', 'PI_OFFLINE']) Reflect.deleteProperty(process.env, name)
  for (const [name, value] of saved) if (value !== undefined) process.env[name] = value
})

async function bridge(): Promise<Harness> {
  const modelRuntime = await ModelRuntime.create()
  modelRuntime.registerNativeProvider(scriptedProvider().provider)
  await modelRuntime.refresh({ allowNetwork: false })
  const agent = createPiAgent({ host: await createSdkHost({ modelRuntime }) })
  agents.push(agent)
  const harness = connect(agent.app)
  await harness.connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
  return harness
}

const texts = (updates: readonly SessionUpdate[], kind: 'user_message_chunk' | 'agent_message_chunk'): string[] =>
  updates.flatMap((update) => (update.sessionUpdate === kind && update.content.type === 'text' ? [update.content.text] : []))

const messageIds = (updates: readonly SessionUpdate[]): string[] => updates.flatMap((update) => (update.sessionUpdate === 'agent_message_chunk' && update.messageId != null ? [update.messageId] : []))

async function ask(harness: Harness, sessionId: string, text: string): Promise<string> {
  harness.updates.length = 0
  await harness.connection.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text }] })
  return texts(harness.updates, 'agent_message_chunk').join('')
}

const fork = (harness: Harness, sessionId: string, messageId?: string) =>
  harness.connection.agent.request<{ sessionId: string }>('session/fork', {
    sessionId,
    cwd: work,
    mcpServers: [],
    ...(messageId === undefined ? {} : { _meta: { jetbrains: { air: { fork: { version: 1, messageId } } } } }),
  })

async function failure(promise: Promise<unknown>): Promise<RequestError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof RequestError) return error
    throw error
  }
  throw new Error('the request succeeded')
}

async function threeTurns(harness: Harness) {
  const { sessionId } = await harness.connection.agent.request(methods.agent.session.new, { cwd: work, mcpServers: [] })
  await ask(harness, sessionId, 'turn one')
  const firstReply = messageIds(harness.updates)[0] ?? ''
  await ask(harness, sessionId, 'call-tool write {"path":"two.txt","content":"two"}')
  await ask(harness, sessionId, 'turn three')
  return { sessionId, firstReply }
}

const loaded = async (harness: Harness, sessionId: string) => {
  harness.updates.length = 0
  await harness.connection.agent.request(methods.agent.session.load, { sessionId, cwd: work, mcpServers: [] })
  return harness.updates.slice()
}

describe('session/fork of a real Pi session', () => {
  it('forks at the end of the turn that holds a message: the model sees that turn and none after it', async () => {
    const harness = await bridge()
    const { sessionId, firstReply } = await threeTurns(harness)

    const forked = await fork(harness, sessionId, firstReply)

    expect(forked.sessionId).not.toBe(sessionId)
    expect(await ask(harness, forked.sessionId, 'recall')).toBe('remembered:\nturn one')
  })

  it('forks the whole branch when the request names no message', async () => {
    const harness = await bridge()
    const { sessionId } = await threeTurns(harness)

    const forked = await fork(harness, sessionId)

    const recalled = await ask(harness, forked.sessionId, 'recall')
    expect(recalled).toContain('turn one')
    expect(recalled).toContain('turn three')
    expect(recalled).toContain('write: Successfully wrote')
  })

  it('keeps the tool calls and the tool results of the turn that holds the message', async () => {
    const harness = await bridge()
    const { sessionId } = await threeTurns(harness)
    const secondTurn = messageIds(await loaded(harness, sessionId))[1] ?? ''

    const forked = await fork(harness, sessionId, secondTurn)

    const recalled = await ask(harness, forked.sessionId, 'recall')
    expect(secondTurn).toBe('pi-2-0')
    expect(recalled).toContain('call-tool write')
    expect(recalled).toContain('write: Successfully wrote')
    expect(recalled).not.toContain('turn three')
  })

  it('answers invalid params for a message the session never sent, and not-found for an unknown session', async () => {
    const harness = await bridge()
    const { sessionId } = await threeTurns(harness)

    const unknownMessage = await failure(fork(harness, sessionId, 'pi-0-7'))
    const unknownSession = await failure(fork(harness, 'no-such-session', 'pi-0-0'))

    expect(unknownMessage.code).toBe(-32602)
    expect(unknownMessage.message).toContain(`Fork point message pi-0-7 was not found in session ${sessionId}`)
    expect(unknownSession.code).toBe(-32002)
    expect(readdirSync(sessionDir).filter((name) => name.endsWith('.jsonl'))).toHaveLength(1)
  })

  it('survives session/load of the new id, which replays only the kept turns, while the source keeps all three', async () => {
    const harness = await bridge()
    const { sessionId, firstReply } = await threeTurns(harness)
    const forked = await fork(harness, sessionId, firstReply)

    const forkReplay = await loaded(harness, forked.sessionId)
    const sourceReplay = await loaded(harness, sessionId)

    expect(texts(forkReplay, 'user_message_chunk')).toEqual(['turn one'])
    expect(texts(forkReplay, 'agent_message_chunk')).toEqual(['echo: turn one'])
    expect(texts(sourceReplay, 'user_message_chunk')).toEqual(['turn one', 'call-tool write {"path":"two.txt","content":"two"}', 'turn three'])
  })

  it('writes only the new session file, inside the session folder, and leaves the source file as it was', async () => {
    const harness = await bridge()
    const { sessionId, firstReply } = await threeTurns(harness)
    const before = readdirSync(sessionDir)

    await fork(harness, sessionId, firstReply)

    const after = readdirSync(sessionDir)
    expect(after.filter((name) => !before.includes(name))).toHaveLength(1)
    expect(after).toHaveLength(before.length + 1)
    expect(readdirSync(root).sort()).toEqual(['agent', 'sessions', 'work'])
    expect(existsSync(join(root, 'agent', 'sessions'))).toBe(false)
  })

  it('keeps the source answering with its own history after a fork', async () => {
    const harness = await bridge()
    const { sessionId, firstReply } = await threeTurns(harness)
    await fork(harness, sessionId, firstReply)

    const recalled = await ask(harness, sessionId, 'recall')

    expect(recalled).toContain('turn three')
  })
})
