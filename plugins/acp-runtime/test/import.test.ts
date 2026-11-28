import { mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RequestError } from '@agentclientprotocol/sdk'
import type { EventDraft, SessionId, TranscriptEvent } from '@mishu/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentStore } from '../src/agents.ts'
import { importedBefore, WHY_BEFORE_IMPORT } from '../src/branch.ts'
import { framedTurns, importableOf, importedIds, listFailure, loadFailure } from '../src/import.ts'
import { SessionError } from '../src/sessions.ts'
import { boot, removeDir, seedExternalSession, tempDir, waitFor } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

const NOW = Date.parse('2026-11-28T12:00:00.000Z')
const info = (sessionId: string, extra: Record<string, unknown> = {}) => ({ sessionId, cwd: '/work', ...extra })

describe('importableOf', () => {
  it('sorts the newest first, drops repeats and relative folders, and flags what is already in Mishu', () => {
    const imported = new Map<string, SessionId>([['b', 'mishu-b' as SessionId]])
    const { sessions, truncated } = importableOf(
      [info('a', { updatedAt: '2026-11-01T00:00:00Z' }), info('b', { updatedAt: '2026-11-20T00:00:00Z', title: '  Fix it  ' }), info('a', { updatedAt: '2026-11-25T00:00:00Z' }), { sessionId: 'c', cwd: 'relative' }],
      imported,
      NOW,
    )
    expect(truncated).toBe(false)
    expect(sessions.map((s) => s.agentSessionId)).toEqual(['b', 'a'])
    expect(sessions[0]).toMatchObject({ title: 'Fix it', imported: 'mishu-b', updatedAt: '2026-11-20T00:00:00.000Z' })
    expect(sessions[1]).toMatchObject({ title: null, imported: null })
  })

  it('flags a session active in the last ten minutes, and reads the message count of the agent', () => {
    const { sessions } = importableOf([info('new', { updatedAt: new Date(NOW - 9 * 60_000).toISOString(), _meta: { messageCount: 4 } }), info('old', { updatedAt: new Date(NOW - 11 * 60_000).toISOString() }), info('never')], new Map(), NOW)
    expect(Object.fromEntries(sessions.map((s) => [s.agentSessionId, s.recentlyActive]))).toEqual({ new: true, old: false, never: false })
    expect(sessions.find((s) => s.agentSessionId === 'new')?.messages).toBe(4)
    expect(sessions.find((s) => s.agentSessionId === 'old')?.messages).toBeUndefined()
  })

  it('keeps the newest 500 and says it cut the rest', () => {
    const many = Array.from({ length: 503 }, (_, i) => info(`s${String(i)}`, { updatedAt: new Date(NOW - i * 1000).toISOString() }))
    const { sessions, truncated } = importableOf(many, new Map(), NOW)
    expect(sessions).toHaveLength(500)
    expect(truncated).toBe(true)
    expect(sessions[0]?.agentSessionId).toBe('s0')
  })

  it('maps native ids to Mishu sessions of the same agent only', () => {
    const found = importedIds(
      [
        { id: 'm1', agent: 'claude', agentSessionId: 'x' },
        { id: 'm2', agent: 'codex', agentSessionId: 'x' },
        { id: 'm3', agent: 'claude' },
      ] as never,
      'claude',
    )
    expect([...found]).toEqual([['x', 'm1']])
  })
})

describe('importableOf details', () => {
  it('reads a last activity it cannot parse as unknown, and a title of blanks as none', () => {
    const { sessions } = importableOf([info('a', { updatedAt: 'not a time', title: '   ' })], new Map(), NOW)
    expect(sessions[0]).toMatchObject({ updatedAt: null, title: null, recentlyActive: false })
  })

  it('ignores a message count that is not a whole number', () => {
    const { sessions } = importableOf([info('a', { _meta: { messageCount: 1.5 } }), info('b', { _meta: { messageCount: -1 } }), info('c', { _meta: { messageCount: 0 } })], new Map(), NOW)
    expect(Object.fromEntries(sessions.map((s) => [s.agentSessionId, s.messages]))).toEqual({ a: undefined, b: undefined, c: 0 })
  })
})

describe('where an agent keeps its sessions', () => {
  it('names the folder of the account the adapter reads, from its own environment first and from the home folder otherwise', () => {
    expect(agentStore('claude', { CLAUDE_CONFIG_DIR: '/acct/claude' }, '/home/u')).toBe('/acct/claude')
    expect(agentStore('claude', { HOME: '/h' }, '/home/u')).toBe('/h/.claude')
    expect(agentStore('claude', {}, '/home/u')).toBe('/home/u/.claude')
    expect(agentStore('codex', { CODEX_HOME: '/acct/codex' }, '/home/u')).toBe('/acct/codex')
    expect(agentStore('codex', {}, '/home/u')).toBe('/home/u/.codex')
    expect(agentStore('pi', { PI_CODING_AGENT_DIR: '/acct/pi' }, '/home/u')).toBe('/acct/pi')
    expect(agentStore('pi', {}, '/home/u')).toBe('/home/u/.pi/agent')
    expect(agentStore('opencode', {}, '/home/u')).toBeUndefined()
  })
})

describe('importedBefore', () => {
  const at = { seq: 1, ts: '2026-11-28T10:00:00.000Z' }
  const events: TranscriptEvent[] = [
    { ...at, kind: 'user', id: 'old', text: 'a', images: [] },
    { ...at, kind: 'imported', agent: 'fake', messages: 1 },
    { ...at, kind: 'user', id: 'new', text: 'b', images: [] },
  ]

  it('is true only for a message written before the import marker', () => {
    expect(importedBefore(events, 'old')).toBe(true)
    expect(importedBefore(events, 'new')).toBe(false)
    expect(importedBefore(events, 'nope')).toBe(false)
    expect(importedBefore(events.slice(0, 1), 'old')).toBe(false)
  })
})

describe('framedTurns', () => {
  const user = (id: string): EventDraft => ({ kind: 'user', id, text: id, images: [] })
  const said = (id: string): EventDraft => ({ kind: 'assistant', messageId: id, text: id })
  const running: EventDraft = { kind: 'status', status: { state: 'running' } }
  const idle: EventDraft = { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }

  it('opens a turn at each user message and closes it before the next one and at the end', () => {
    expect(framedTurns([user('u1'), said('a1'), user('u2'), said('a2')])).toEqual([user('u1'), running, said('a1'), idle, user('u2'), running, said('a2'), idle])
  })

  it('ends a tool that never finished before the turn closes', () => {
    const start: EventDraft = { kind: 'tool.start', toolCallId: 't1', title: 'x', toolKind: 'other' }
    const framed = framedTurns([user('u1'), start, user('u2')])
    expect(framed.slice(0, 5)).toEqual([user('u1'), running, start, { kind: 'tool.end', toolCallId: 't1', ok: false, output: '', fullOutputLength: 0, durationMs: 0 }, idle])
  })

  it('keeps a tool that ended in its turn untouched, and frames output that has no user message before it', () => {
    const start: EventDraft = { kind: 'tool.start', toolCallId: 't1', title: 'x', toolKind: 'other' }
    const end: EventDraft = { kind: 'tool.end', toolCallId: 't1', ok: true, output: '', fullOutputLength: 0, durationMs: 1 }
    expect(framedTurns([said('a0'), start, end])).toEqual([running, said('a0'), start, end, idle])
    expect(framedTurns([])).toEqual([])
  })

  it('does not open a turn for a title or a command list alone', () => {
    expect(framedTurns([{ kind: 'title', text: 't' }, { kind: 'commands', commands: [] }])).toEqual([{ kind: 'title', text: 't' }, { kind: 'commands', commands: [] }])
  })
})

describe('what the user is told when the agent refuses', () => {
  it('says the agent is not signed in', () => {
    const list = listFailure('codex', new RequestError(-32000, 'Authentication required'))
    expect(list).toBeInstanceOf(SessionError)
    expect(list.message).toBe('Codex is not signed in, so it cannot list its sessions. Sign in to Codex in a terminal, then try again.')
    expect(loadFailure('claude', new RequestError(-32000, 'Authentication required')).message).toContain('Claude Code is not signed in, so it cannot open that session.')
  })

  it('knows each way an agent says it has no such session of saying it has no such session', () => {
    const gone = (error: RequestError) => loadFailure('x' as never, error).code
    expect(gone(new RequestError(-32603, 'Internal error', { details: 'no rollout found for thread id abc' }))).toBe('not-found')
    expect(gone(new RequestError(-32602, 'Invalid params: session not found: ses_1'))).toBe('not-found')
    expect(gone(new RequestError(-32603, 'Internal error', { details: 'disk on fire' }))).toBe('agent-unavailable')
    expect(loadFailure('pi', new RequestError(-32603, 'Internal error', { details: 'disk on fire' })).message).toBe('Pi could not load that session: disk on fire')
    expect(gone(new RequestError(-32602, 'cwd must be an absolute path'))).toBe('agent-unavailable')
  })

  it('says the session is gone or too old, and passes any other reason on', () => {
    const gone = loadFailure('codex', new RequestError(-32002, 'Resource not found'))
    expect(gone).toMatchObject({ code: 'not-found', message: 'Codex no longer has that session. It may have been deleted, or it is too old for Codex to load.' })
    expect(loadFailure('pi', new Error('boom')).message).toBe('Pi could not load that session: boom')
    expect(listFailure('opencode', new Error('boom')).message).toBe('OpenCode could not list its sessions: boom')
  })
})

let dir = ''
let cwd = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await realpath(await tempDir('mishu-import-'))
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
  const runtime = await boot(dir, { MISHU_FAKE_LIST: '1', MISHU_FAKE_FORK: '1', ...env })
  running.push(runtime)
  return runtime
}

async function restart(): Promise<Runtime> {
  const old = running.pop()
  if (old !== undefined) {
    await old.sessions.close()
    await old.host.dispose()
  }
  return start()
}

const whenIdle = (runtime: Runtime, id: string): Promise<void> => waitFor(() => runtime.sessions.get(id)?.status === 'idle', `session ${id} to be idle`)

const lastReply = (runtime: Runtime, id: string): string => {
  const found = runtime.sessions.events(id).findLast((e) => e.kind === 'assistant')
  return found?.kind === 'assistant' ? found.text : ''
}

const FACT = 'Remember: the code word is PINEAPPLE-42.'

async function seedTwo(): Promise<void> {
  await seedExternalSession(dir, { id: 'ext-1', cwd, title: 'Plan the pineapple', updatedAt: '2026-11-20T10:00:00.000Z', turns: [{ user: FACT, assistant: 'Noted.', tool: 'ls' }, { user: 'and one more thing', assistant: 'Sure.' }] })
  await seedExternalSession(dir, { id: 'ext-2', cwd: join(dir, 'elsewhere'), updatedAt: '2026-11-21T10:00:00.000Z', turns: [{ user: 'other folder', assistant: 'ok' }] })
}

describe('listing what the agent already has', () => {
  it('lists the sessions of the agent with title, folder, last activity and message count', async () => {
    await seedTwo()
    const { sessions } = await start()
    const listed = await sessions.listImportable('fake')
    expect(listed.agent).toBe('fake')
    expect(listed.store).toBe(join(dir, 'fake-agent'))
    expect(listed.truncated).toBe(false)
    expect(listed.sessions.map((s) => s.agentSessionId)).toEqual(['ext-2', 'ext-1'])
    expect(listed.sessions[1]).toEqual({ agentSessionId: 'ext-1', cwd, title: 'Plan the pineapple', updatedAt: '2026-11-20T10:00:00.000Z', messages: 2, imported: null, recentlyActive: false })
  })

  it('filters by folder and follows the cursor of a paged list', async () => {
    for (let i = 0; i < 5; i++) await seedExternalSession(dir, { id: `p${String(i)}`, cwd: i < 4 ? cwd : join(dir, 'other'), turns: [{ user: `q${String(i)}`, assistant: 'a' }] })
    const { sessions } = await start({ MISHU_FAKE_LIST_PAGE: '2' })
    expect((await sessions.listImportable('fake')).sessions).toHaveLength(5)
    expect((await sessions.listImportable('fake', { cwd })).sessions.map((s) => s.cwd)).toEqual([cwd, cwd, cwd, cwd])
  })

  it('stops following the cursor after fifty pages and says the list is cut', async () => {
    for (let i = 0; i < 55; i++) await seedExternalSession(dir, { id: `many-${String(i).padStart(2, '0')}`, cwd, turns: [{ user: `q${String(i)}`, assistant: 'a' }] })
    const { sessions } = await start({ MISHU_FAKE_LIST_PAGE: '1' })
    const listed = await sessions.listImportable('fake')
    expect(listed.sessions).toHaveLength(50)
    expect(listed.truncated).toBe(true)
  })

  it('finds sessions of a folder that is reached through a symlink, as the agents keep the real path', async () => {
    const real = join(dir, 'real-folder')
    await mkdir(real)
    await symlink(real, join(dir, 'link-folder'))
    await seedExternalSession(dir, { id: 'linked', cwd: await realpath(real), turns: [{ user: 'q', assistant: 'a' }] })
    const { sessions } = await start()
    expect((await sessions.listImportable('fake', { cwd: join(dir, 'link-folder') })).sessions.map((s) => s.agentSessionId)).toEqual(['linked'])
  })

  it('says plainly when the agent offers no list', async () => {
    const { sessions } = await start({ MISHU_FAKE_LIST: '0' })
    await expect(sessions.listImportable('fake')).rejects.toMatchObject({ code: 'agent-unavailable', message: 'The fake agent does not offer a list of its sessions, so Mishu cannot import from it.' })
  })

  it('refuses an agent that is not installed with a plain sentence', async () => {
    const { sessions } = await start()
    await expect(sessions.listImportable('dsh')).rejects.toMatchObject({ code: 'agent-unavailable', message: 'dsh is not installed' })
  })
})

describe('importing a session', () => {
  it('shows the whole earlier conversation as transcript events, framed as turns, and ends with a marker', async () => {
    await seedTwo()
    const { sessions } = await start()
    const { session, existing } = await sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd, title: 'Plan the pineapple', updatedAt: '2026-11-20T10:00:00.000Z' })
    expect(existing).toBe(false)
    expect(session).toMatchObject({ agent: 'fake', agentSessionId: 'ext-1', cwd, started: true, title: 'Plan the pineapple', status: 'idle', imported: { messages: 2 } })
    const events = sessions.events(session.id)
    expect(events.flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual([FACT, 'and one more thing'])
    expect(events.flatMap((e) => (e.kind === 'assistant' ? [[e.messageId, e.text]] : []))).toEqual([
      ['ext-1-a0', 'Noted.'],
      ['ext-1-a1', 'Sure.'],
    ])
    expect(events.find((e) => e.kind === 'tool.start')).toMatchObject({ toolCallId: 'ext-1-t0', title: 'ls' })
    expect(events.find((e) => e.kind === 'tool.end')).toMatchObject({ toolCallId: 'ext-1-t0', ok: true })
    expect(events.map((e) => e.kind).filter((k) => k === 'status')).toHaveLength(4)
    expect(events.at(-1)).toMatchObject({ kind: 'imported', agent: 'fake', messages: 2, lastActivity: '2026-11-20T10:00:00.000Z' })
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
    expect(events.some((e) => e.kind === 'checkpoint'), 'imported history has no file checkpoints').toBe(false)
    expect(events.slice(0, -1).every((e) => e.replayed === true), 'every replayed event is marked, because the agent gave no time for it').toBe(true)
  })

  it('opens the existing session when the same native session is imported again, also at the same moment', async () => {
    await seedTwo()
    const { sessions } = await start()
    const request = { agent: 'fake', agentSessionId: 'ext-1', cwd } as const
    const [first, second] = await Promise.all([sessions.importSession(request), sessions.importSession(request)])
    expect(second.session.id).toBe(first.session.id)
    expect(second.existing).toBe(true)
    const again = await sessions.importSession(request)
    expect(again).toMatchObject({ existing: true, session: { id: first.session.id } })
    expect(sessions.list()).toHaveLength(1)
    expect(sessions.events(first.session.id).filter((e) => e.kind === 'imported')).toHaveLength(1)
    const listed = await sessions.listImportable('fake')
    expect(listed.sessions.find((s) => s.agentSessionId === 'ext-1')?.imported).toBe(first.session.id)
  })

  it('does not write to the files of the agent', async () => {
    const path = await seedExternalSession(dir, { id: 'ext-1', cwd, turns: [{ user: FACT, assistant: 'Noted.' }] })
    const before = await readFile(path, 'utf8')
    const { sessions } = await start()
    await sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })
    expect(await readFile(path, 'utf8')).toBe(before)
  })

  it('names the session from the first message when the agent gave no title, and takes the title the user chose', async () => {
    await seedExternalSession(dir, { id: 'ext-1', cwd, turns: [{ user: 'Fix the login bug please', assistant: 'ok' }] })
    await seedExternalSession(dir, { id: 'ext-2', cwd, turns: [{ user: 'x', assistant: 'ok' }] })
    const { sessions } = await start()
    expect((await sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })).session.title).toBe('Fix the login bug please')
    expect((await sessions.importSession({ agent: 'fake', agentSessionId: 'ext-2', cwd, title: 'My name' })).session.title).toBe('My name')
  })

  it('leaves no session behind when the agent cannot load it, and says why', async () => {
    await seedExternalSession(dir, { id: 'ext-1', cwd, unloadable: 'disk on fire', turns: [{ user: 'a', assistant: 'b' }] })
    const { sessions } = await start()
    await expect(sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })).rejects.toMatchObject({ code: 'agent-unavailable', message: 'The fake agent could not load that session: disk on fire' })
    await seedExternalSession(dir, { id: 'ext-3', cwd, unloadable: 'no rollout found for thread id ext-3', turns: [{ user: 'a', assistant: 'b' }] })
    await expect(sessions.importSession({ agent: 'fake', agentSessionId: 'ext-3', cwd })).rejects.toMatchObject({ code: 'not-found' })
    await expect(sessions.importSession({ agent: 'fake', agentSessionId: 'missing', cwd })).rejects.toMatchObject({ code: 'not-found', message: 'The fake agent no longer has that session. It may have been deleted, or it is too old for The fake agent to load.' })
    expect(sessions.list()).toEqual([])
  })

  it('refuses an agent that cannot load sessions with a plain sentence', async () => {
    await seedTwo()
    const { sessions } = await start({ MISHU_FAKE_NO_LOAD: '1' })
    await expect(sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })).rejects.toMatchObject({ code: 'agent-unavailable', message: 'The fake agent cannot open earlier sessions, so Mishu cannot import from it.' })
    expect(sessions.list()).toEqual([])
  })

  it('takes the title the agent announced while it replayed, when the user chose none', async () => {
    const stateDir = join(dir, 'fake-agent')
    await mkdir(stateDir, { recursive: true })
    await writeFile(join(stateDir, 'ext-1.json'), JSON.stringify({ cwd, model: 'fake-fast', mode: 'default', updates: [{ sessionUpdate: 'user_message_chunk', messageId: 'u', content: { type: 'text', text: 'first words' } }, { sessionUpdate: 'session_info_update', title: 'Named by the agent' }, { sessionUpdate: 'agent_message_chunk', messageId: 'a', content: { type: 'text', text: 'ok' } }] }))
    const { sessions } = await start()
    expect((await sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })).session.title).toBe('Named by the agent')
  })

  it('refuses a session whose folder is gone', async () => {
    await seedExternalSession(dir, { id: 'ext-1', cwd: join(dir, 'gone'), turns: [{ user: 'a', assistant: 'b' }] })
    const { sessions } = await start()
    await expect(sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd: join(dir, 'gone') })).rejects.toMatchObject({ code: 'bad-request', message: `The folder ${join(dir, 'gone')} no longer exists, so that session cannot be continued there.` })
    expect(sessions.list()).toEqual([])
  })

  it('applies the model the user remembered for the agent, as a new session does', async () => {
    await seedTwo()
    const { sessions } = await start()
    const first = await sessions.create({ agent: 'fake', cwd })
    await sessions.setConfig(first.id, 'model', 'fake-smart')
    const { session } = await sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })
    expect(session.configOptions?.find((o) => o.category === 'model')).toMatchObject({ currentValue: 'fake-smart' })
    expect(session.config).toMatchObject({ model: 'fake-smart' })
  })
})

describe('continuing an imported session', () => {
  it('answers with the earlier history, also after the server restarted, without repeating the replayed events', async () => {
    await seedTwo()
    const first = await start()
    const { session } = await first.sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })
    await (await first.sessions.prompt(session.id, 'recall')).done
    expect(lastReply(first, session.id)).toContain('PINEAPPLE-42')
    expect(lastReply(first, session.id)).toContain('and one more thing')
    const before = first.sessions.events(session.id).length
    const sent = first.sessions.events(session.id)
    const afterMarker = sent.slice(sent.findLastIndex((e) => e.kind === 'imported') + 1)
    expect(afterMarker.some((e) => e.kind === 'user'), 'the prompt after the import is in the log').toBe(true)
    expect(afterMarker.some((e) => e.replayed === true), 'what comes after the import is not marked').toBe(false)
    const second = await restart()
    expect(second.sessions.get(session.id)).toMatchObject({ agentSessionId: 'ext-1', imported: { messages: 2 } })
    await second.sessions.load(session.id)
    expect(second.sessions.events(session.id), 'reopening replays what is stored and adds nothing').toHaveLength(before)
    await (await second.sessions.prompt(session.id, 'recall')).done
    await whenIdle(second, session.id)
    expect(lastReply(second, session.id)).toContain('PINEAPPLE-42')
    expect(lastReply(second, session.id)).toContain('[3] recall')
    const users = second.sessions.events(session.id).flatMap((e) => (e.kind === 'user' ? [e.text] : []))
    expect(users).toEqual([FACT, 'and one more thing', 'recall', 'recall'])
  })

  it('numbers a new turn of an agent that sends no message ids after the imported ones', async () => {
    const stateDir = join(dir, 'fake-agent')
    await mkdir(stateDir, { recursive: true })
    await writeFile(join(stateDir, 'ext-1.json'), JSON.stringify({ cwd, model: 'fake-fast', mode: 'default', updates: [{ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hello' } }, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi there' } }] }))
    const runtime = await start()
    const { session } = await runtime.sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })
    await (await runtime.sessions.prompt(session.id, 'pong')).done
    const ids = runtime.sessions.events(session.id).flatMap((e) => (e.kind === 'assistant' ? [e.messageId] : []))
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('rewinding an imported session', () => {
  async function imported(): Promise<{ runtime: Runtime; id: string; users: string[] }> {
    await seedTwo()
    const runtime = await start()
    const { session } = await runtime.sessions.importSession({ agent: 'fake', agentSessionId: 'ext-1', cwd })
    await (await runtime.sessions.prompt(session.id, 'pong')).done
    const users = runtime.sessions.events(session.id).flatMap((e) => (e.kind === 'user' ? [e.id] : []))
    return { runtime, id: session.id, users }
  }

  it('says the files of a point before the import cannot be restored, and the files of a point after it can be asked for', async () => {
    const { runtime, id, users } = await imported()
    const before = await runtime.sessions.branchPreview(id, users[1] ?? '')
    expect(before.files).toEqual({ state: 'unavailable', why: WHY_BEFORE_IMPORT })
    const after = await runtime.sessions.branchPreview(id, users[2] ?? '')
    expect(after.files).not.toMatchObject({ why: WHY_BEFORE_IMPORT })
    await expect(runtime.sessions.branch(id, { userId: users[1] ?? '', action: 'rewind', files: 'restore' })).rejects.toMatchObject({ code: 'bad-request', message: WHY_BEFORE_IMPORT })
  })

  it('rewinds the conversation to a point before the import, and the agent forgets what came after', async () => {
    const { runtime, id, users } = await imported()
    const result = await runtime.sessions.branch(id, { userId: users[1] ?? '', action: 'rewind', files: 'keep' })
    expect(result).toMatchObject({ sent: false, draft: 'and one more thing' })
    expect(result.session.branch).toMatchObject({ context: 'forked', filesRestored: false })
    await (await runtime.sessions.prompt(result.session.id, 'recall')).done
    const said = lastReply(runtime, result.session.id)
    expect(said).toContain('PINEAPPLE-42')
    expect(said).not.toContain('and one more thing')
  })
})
