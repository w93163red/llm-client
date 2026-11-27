import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TranscriptEvent } from '@mishu/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentRegistry } from '../src/agents.ts'
import { carriedCopy, openToolEnds, planBranch, replayPreamble } from '../src/branch.ts'
import type { Checkpoints } from '../src/branch.ts'
import type { CleanupRequest, SnapshotResult } from '../src/checkpoints.ts'
import { SessionError, SessionService } from '../src/sessions.ts'
import { SessionStore } from '../src/store.ts'
import { AttachmentsService } from '../src/index.ts'
import { boot, distinctPdf, distinctPng, kinds, removeDir, tempDir, waitFor } from './helpers.ts'

type Runtime = Awaited<ReturnType<typeof boot>>

const TS = '2026-11-26T10:00:00.000Z'

function user(seq: number, id: string, text: string): TranscriptEvent {
  return { kind: 'user', seq, ts: TS, id, text, images: [] }
}
function say(seq: number, messageId: string, text: string): TranscriptEvent {
  return { kind: 'assistant', seq, ts: TS, messageId, text }
}
function idle(seq: number): TranscriptEvent {
  return { kind: 'status', seq, ts: TS, status: { state: 'idle', stopReason: 'end_turn' } }
}

describe('planBranch', () => {
  const log: TranscriptEvent[] = [user(1, 'u1', 'first'), say(2, 'a1', 'one'), idle(3), user(4, 'u2', 'second'), say(5, 'a2', 'two'), idle(6), user(7, 'u3', 'third')]

  it('cuts after the last agent message before the replaced message and names it', () => {
    const plan = planBranch(log, 'u3')
    expect(plan?.turns).toBe(2)
    expect(plan?.native?.forkMessageId).toBe('a2')
    expect(plan?.native?.carried.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5])
    expect(plan?.native?.dropped).toBe(0)
  })

  it('has nothing to carry before the first message', () => {
    const plan = planBranch(log, 'u1')
    expect(plan).toMatchObject({ turns: 0, native: null })
    expect(plan?.before).toEqual([])
  })

  it('has no native cut when no agent message came before, and counts the messages the agent never answered', () => {
    const none = planBranch([user(1, 'u1', 'a'), idle(2), user(3, 'u2', 'b')], 'u2')
    expect(none).toMatchObject({ turns: 1, native: null })
    const unanswered = planBranch([user(1, 'u1', 'a'), say(2, 'a1', 'x'), idle(3), user(4, 'u2', 'b'), idle(5), user(6, 'u3', 'c')], 'u3')
    expect(unanswered?.native).toMatchObject({ forkMessageId: 'a1', dropped: 1 })
  })

  it('does not count a skill-review marker as a turn', () => {
    const marker: TranscriptEvent = { kind: 'user', seq: 4, ts: TS, id: 'r', text: 'review', images: [], origin: 'skill-review' }
    expect(planBranch([user(1, 'u1', 'a'), say(2, 'a1', 'x'), idle(3), marker, user(5, 'u2', 'b')], 'u2')?.turns).toBe(1)
  })

  it('finds nothing for an unknown message', () => {
    expect(planBranch(log, 'nope')).toBeUndefined()
  })

  it('flags a cut whose agent message was itself carried', () => {
    const carried = { ...say(2, 'a1', 'one'), carried: true as const }
    expect(planBranch([user(1, 'u1', 'a'), carried, user(3, 'u2', 'b')], 'u2')?.native?.fromReplayedContext).toBe(true)
  })
})

describe('carrying events', () => {
  it('renumbers from 1, keeps ts and ids, and flags every event', () => {
    const copied = carriedCopy([user(5, 'u1', 'a'), say(9, 'a1', 'x')], [])
    expect(copied.map((e) => e.seq)).toEqual([1, 2])
    expect(copied.every((e) => e.carried === true && e.ts === TS)).toBe(true)
    expect(copied[0]).toMatchObject({ id: 'u1' })
  })

  it('ends the tools that were open at the cut', () => {
    const start: TranscriptEvent = { kind: 'tool.start', seq: 1, ts: TS, toolCallId: 't1', title: 'x', toolKind: 'other' }
    const closing = openToolEnds([start])
    expect(closing).toEqual([{ kind: 'tool.end', toolCallId: 't1', ok: false, output: '', fullOutputLength: 0, durationMs: 0 }])
    expect(openToolEnds([start, { kind: 'tool.end', seq: 2, ts: TS, toolCallId: 't1', ok: true, output: '', fullOutputLength: 0, durationMs: 1 }])).toEqual([])
    expect(carriedCopy([start], closing).map((e) => e.kind)).toEqual(['tool.start', 'tool.end'])
  })

  it('writes the replayed text, in order, without tool calls, and notes the omitted ones when it is long', () => {
    const text = replayPreamble([user(1, 'u1', 'hello'), say(2, 'a1', 'hi there'), user(3, 'u2', 'again')])
    expect(text).toContain('User: hello\n\nAssistant: hi there\n\nUser: again\n\n')
    expect(text.endsWith('The new message follows.\n\n')).toBe(true)
    expect(replayPreamble([])).toBe('')
    const long = replayPreamble([user(1, 'u1', 'x'.repeat(70_000)), user(2, 'u2', 'y'.repeat(70_000)), user(3, 'u3', 'short')])
    expect(long).toContain('[1 earlier messages omitted]')
    expect(long).not.toContain('x'.repeat(100))
  })
})

let dir = ''
let cwd = ''
const running: Runtime[] = []

beforeEach(async () => {
  dir = await tempDir('mishu-branch-')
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

async function start(env: NodeJS.ProcessEnv = { MISHU_FAKE_FORK: '1' }): Promise<Runtime> {
  const runtime = await boot(dir, env)
  running.push(runtime)
  return runtime
}

async function say3(runtime: Runtime, agent: 'fake' | 'opencode' = 'fake') {
  const { sessions } = runtime
  const { id } = await sessions.create({ agent, cwd })
  for (const text of ['pong', 'remember apples', 'remember pears']) await (await sessions.prompt(id, text)).done
  const users = sessions.events(id).flatMap((e) => (e.kind === 'user' ? [e] : []))
  return { id, users }
}

const whenIdle = (runtime: Runtime, id: string): Promise<void> => waitFor(() => runtime.sessions.get(id)?.status === 'idle', `session ${id} to be idle`)

const lastReply = (runtime: Runtime, id: string): string => {
  const found = runtime.sessions.events(id).findLast((e) => e.kind === 'assistant')
  return found?.kind === 'assistant' ? found.text : ''
}

describe('branching with an agent that forks at a message', () => {
  it('edits the third message: the new session keeps messages one and two and the agent remembers only those', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const result = await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'edit', text: 'remember plums', files: 'keep' })
    expect(result.sent).toBe(true)
    const branched = result.session
    await whenIdle(runtime, branched.id)
    expect(branched.id).not.toBe(id)
    expect(branched.branch).toMatchObject({ from: id, beforeUserId: users[2]?.id, context: 'forked', replayPending: false, filesRestored: false })
    const events = runtime.sessions.events(branched.id)
    const marker = events.findIndex((e) => e.kind === 'branch')
    expect(events.slice(0, marker).every((e) => e.carried === true)).toBe(true)
    expect(events.slice(marker + 1).some((e) => e.carried === true)).toBe(false)
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
    expect(events.slice(0, marker).flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual(['pong', 'remember apples'])
    expect(events[marker]).toMatchObject({ kind: 'branch', from: id, context: 'forked', filesRestored: false })
    expect(events[marker - 1]?.kind, 'the carried log ends at the last agent message the fork keeps').toBe('assistant')
    expect(events.slice(marker + 1).find((e) => e.kind === 'user')).toMatchObject({ text: 'remember plums' })
    expect(runtime.sessions.get(branched.id), 'a forked branch is a started session that keeps its title').toMatchObject({ started: true, title: 'pong', titleLocked: true })
    await (await runtime.sessions.prompt(branched.id, 'recall')).done
    const recalled = lastReply(runtime, branched.id)
    expect(recalled).toContain('remember apples')
    expect(recalled).toContain('remember plums')
    expect(recalled).not.toContain('remember pears')
  })

  it('leaves the source session as it was', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const before = JSON.stringify(runtime.sessions.events(id))
    await runtime.sessions.branch(id, { userId: users[1]?.id ?? '', action: 'rewind', files: 'keep' })
    expect(JSON.stringify(runtime.sessions.events(id))).toBe(before)
    await (await runtime.sessions.prompt(id, 'recall')).done
    expect(lastReply(runtime, id)).toContain('remember pears')
  })

  it('rewinds without sending, returns the original text, and leaves the new session idle', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const result = await runtime.sessions.branch(id, { userId: users[1]?.id ?? '', action: 'rewind', files: 'keep' })
    expect(result).toMatchObject({ sent: false, draft: 'remember apples' })
    expect(result.session.status).toBe('idle')
    expect(result.session.started, 'a forked agent session is already started').toBe(true)
    expect(runtime.sessions.events(result.session.id).filter((e) => e.kind === 'user' && e.carried !== true)).toHaveLength(0)
    await (await runtime.sessions.prompt(result.session.id, 'recall')).done
    const recalled = lastReply(runtime, result.session.id)
    expect(recalled).toContain('pong')
    expect(recalled).not.toContain('apples')
  })

  it('retries the last reply: the same text is sent again in a new session', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const result = await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'retry', files: 'keep' })
    await whenIdle(runtime, result.session.id)
    const events = runtime.sessions.events(result.session.id)
    expect(events.findLast((e) => e.kind === 'user')).toMatchObject({ text: 'remember pears' })
    expect(events.filter((e) => e.kind === 'user' && e.carried !== true)).toHaveLength(1)
  })

  it('sends an edited message with the images and files of the original', async () => {
    const runtime = await start()
    const attachments = runtime.host.service(AttachmentsService)
    if (attachments === undefined) throw new Error('no attachment store')
    const png = attachments.put(distinctPng(3), 'image/png')
    const pdf = attachments.put(distinctPdf(4), 'application/pdf')
    const { sessions } = runtime
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'look at these', 'look at these', undefined, { images: [png.id], files: [{ id: pdf.id, name: 'paper.pdf' }], mentions: [] })).done
    const original = sessions.events(id).find((e) => e.kind === 'user')
    const userId = original?.kind === 'user' ? original.id : ''
    const result = await sessions.branch(id, { userId, action: 'edit', text: 'look again', files: 'keep' })
    await whenIdle(runtime, result.session.id)
    const sent = sessions.events(result.session.id).find((e) => e.kind === 'user' && e.carried !== true)
    expect(sent).toMatchObject({ text: 'look again', images: [{ id: png.id }], files: [{ id: pdf.id, name: 'paper.pdf' }] })
  })

  it('branches before the first message into a session with nothing carried, and titles it from the new text', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const result = await runtime.sessions.branch(id, { userId: users[0]?.id ?? '', action: 'edit', text: 'Plan the garden', files: 'keep' })
    expect(result.session.branch).toMatchObject({ context: 'fresh', replayPending: false })
    await whenIdle(runtime, result.session.id)
    expect(result.session.title).toBe('Plan the garden')
    expect(runtime.sessions.events(result.session.id).some((e) => e.carried === true)).toBe(false)
  })

  it('does not publish carried events to observers', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const seen: string[] = []
    runtime.sessions.observe((_session, events) => seen.push(...kinds(events)))
    await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'rewind', files: 'keep' })
    expect(seen).toEqual([])
  })

  it('keeps the carried events and the branch after a restart', async () => {
    const runtime = await start()
    const { id, users } = await say3(runtime)
    const result = await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'edit', text: 'remember plums', files: 'keep' })
    await whenIdle(runtime, result.session.id)
    const before = JSON.stringify(runtime.sessions.events(result.session.id))
    await runtime.sessions.close()
    await runtime.host.dispose()
    running.length = 0
    const again = await start()
    expect(JSON.stringify(again.sessions.events(result.session.id))).toBe(before)
    expect(again.sessions.get(result.session.id)?.branch?.from).toBe(id)
    await (await again.sessions.prompt(result.session.id, 'recall')).done
    expect(lastReply(again, result.session.id)).toContain('remember plums')
    expect(lastReply(again, result.session.id)).not.toContain('remember pears')
    const events = again.sessions.events(result.session.id)
    expect(events.flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual(['pong', 'remember apples', 'remember plums', 'recall'])
  })
})

describe('branching with an agent that cannot cut its memory', () => {
  it('starts a new agent session and sends the earlier messages as text, once', async () => {
    const runtime = await start({ MISHU_FAKE_FORK: '1', MISHU_DEV_FAKE_MODES: '1' })
    const { id, users } = await say3(runtime, 'opencode')
    const result = await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'edit', text: 'remember plums', files: 'keep' })
    expect(result.session.branch).toMatchObject({ context: 'replayed', replayPending: false })
    await whenIdle(runtime, result.session.id)
    const shown = runtime.sessions.events(result.session.id).filter((e) => e.kind === 'user' && e.carried !== true)
    expect(shown).toHaveLength(1)
    expect(shown[0]).toMatchObject({ text: 'remember plums' })
    await (await runtime.sessions.prompt(result.session.id, 'recall')).done
    const recalled = lastReply(runtime, result.session.id)
    expect(recalled).toContain('recalled 2')
    expect(recalled).toContain('User: pong')
    expect(recalled).toContain('User: remember apples')
    expect(recalled).not.toContain('pears')
    expect(recalled.match(/User: remember apples/g)).toHaveLength(1)
  })

  it('keeps the preamble waiting after a rewind until the first message is sent', async () => {
    const runtime = await start({ MISHU_FAKE_FORK: '1', MISHU_DEV_FAKE_MODES: '1' })
    const { id, users } = await say3(runtime, 'opencode')
    const result = await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'rewind', files: 'keep' })
    expect(result.session.branch).toMatchObject({ context: 'replayed', replayPending: true })
    await (await runtime.sessions.prompt(result.session.id, 'recall')).done
    expect(lastReply(runtime, result.session.id)).toContain('User: remember apples')
    expect(runtime.sessions.get(result.session.id)?.branch?.replayPending).toBe(false)
  })

  it('falls back to text with a notice when the agent has no fork', async () => {
    const runtime = await start({})
    const { id, users } = await say3(runtime)
    const result = await runtime.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'rewind', files: 'keep' })
    expect(result.session.branch?.context).toBe('replayed')
  })
})

describe('branching and the agent session behind it', () => {
  it('gives a replayed branch the settings the source had, since its agent session is new', async () => {
    const runtime = await start({ MISHU_FAKE_FORK: '1', MISHU_DEV_FAKE_MODES: '1' })
    const { sessions } = runtime
    const { id } = await sessions.create({ agent: 'opencode', cwd })
    await (await sessions.prompt(id, 'pong')).done
    await sessions.setConfig(id, 'model', 'fake-smart')
    await (await sessions.prompt(id, 'pong again')).done
    const second = sessions.events(id).flatMap((e) => (e.kind === 'user' ? [e.id] : []))[1] ?? ''
    const result = await sessions.branch(id, { userId: second, action: 'rewind', files: 'keep' })
    expect(result.session.branch?.context).toBe('replayed')
    await (await sessions.prompt(result.session.id, 'settings')).done
    expect(lastReply(runtime, result.session.id)).toContain('model=fake-smart')
  })

  it('falls back to text with a notice when the agent cannot find the message, and starts the branch unstarted', async () => {
    const first = await start({})
    const { id, users } = await say3(first)
    await first.sessions.close()
    await first.host.dispose()
    running.length = 0
    await rm(join(dir, 'fake-agent'), { recursive: true, force: true })
    const again = await start()
    const result = await again.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'rewind', files: 'keep' })
    expect(result.session.branch).toMatchObject({ context: 'replayed', replayPending: true })
    expect(result.session.started).toBe(false)
    const note = again.sessions.events(result.session.id).findLast((e) => e.kind === 'branch')
    expect(note).toMatchObject({ notice: expect.stringContaining('could not cut') as unknown })
  })

  it('does not try a native fork at an agent message that was itself carried into a replayed branch', async () => {
    const first = await start({})
    const { id, users } = await say3(first)
    const replayed = await first.sessions.branch(id, { userId: users[2]?.id ?? '', action: 'edit', text: 'remember plums', files: 'keep' })
    await whenIdle(first, replayed.session.id)
    expect(replayed.session.branch?.context).toBe('replayed')
    await first.sessions.close()
    await first.host.dispose()
    running.length = 0
    const again = await start()
    const own = again.sessions.events(replayed.session.id).flatMap((e) => (e.kind === 'user' && e.carried !== true ? [e.id] : []))
    const second = await again.sessions.branch(replayed.session.id, { userId: own[0] ?? '', action: 'rewind', files: 'keep' })
    expect(second.session.branch?.context).toBe('replayed')
    const note = again.sessions.events(second.session.id).findLast((e) => e.kind === 'branch')
    expect(note && 'notice' in note ? note.notice : undefined, 'no native fork was attempted, so nothing failed').toBeUndefined()
  })
})

describe('what is refused', () => {
  it('refuses while the turn runs', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong')).done
    const user = sessions.events(id).find((e) => e.kind === 'user')
    const turn = await sessions.prompt(id, 'slow please')
    await expect(sessions.branch(id, { userId: user?.kind === 'user' ? user.id : '', action: 'rewind', files: 'keep' })).rejects.toMatchObject({ code: 'conflict', message: 'stop the turn first' })
    await sessions.cancel(id)
    await turn.done
  })

  it('refuses a sub-session, an unknown message and a message an agent sent', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const parent = await sessions.create({ agent: 'fake', cwd })
    const child = await sessions.create({ agent: 'fake', cwd }, { parent: parent.id })
    await (await sessions.prompt(child.id, 'pong')).done
    const childUser = sessions.events(child.id).find((e) => e.kind === 'user')
    await expect(sessions.branch(child.id, { userId: childUser?.kind === 'user' ? childUser.id : '', action: 'rewind', files: 'keep' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(sessions.branch(parent.id, { userId: 'nope', action: 'rewind', files: 'keep' })).rejects.toBeInstanceOf(SessionError)
    await (await sessions.prompt(parent.id, 'pong', 'review', 'skill-review')).done
    const marker = sessions.events(parent.id).find((e) => e.kind === 'user')
    await expect(sessions.branch(parent.id, { userId: marker?.kind === 'user' ? marker.id : '', action: 'rewind', files: 'keep' })).rejects.toMatchObject({ code: 'bad-request' })
  })

  it('refuses a file restore for a message that is not in the session', async () => {
    const runtime = await start()
    const { id } = await say3(runtime)
    await expect(runtime.sessions.branch(id, { userId: 'unknown', action: 'rewind', files: 'restore' })).rejects.toMatchObject({ code: 'not-found' })
  })
})

describe('restoring the files', () => {
  it('records a snapshot before each turn the user starts and none for an agent message', async () => {
    const runtime = await start()
    const { id } = await say3(runtime)
    const events = runtime.sessions.events(id)
    const users = events.flatMap((e) => (e.kind === 'user' ? [e.id] : []))
    const checkpoints = events.flatMap((e) => (e.kind === 'checkpoint' ? [e] : []))
    expect(checkpoints.map((c) => c.userId)).toEqual(users)
    expect(checkpoints.every((c) => c.snapshot !== null)).toBe(true)
    const order = events.map((e) => e.kind)
    expect(order.indexOf('checkpoint')).toBeLessThan(order.indexOf('assistant.delta'))
  })

  it('previews, restores the folder with the conversation, and can undo the restore', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await writeFile(join(cwd, 'a.txt'), 'one')
    await (await sessions.prompt(id, 'pong')).done
    await writeFile(join(cwd, 'a.txt'), 'two')
    await (await sessions.prompt(id, 'pong again')).done
    await writeFile(join(cwd, 'a.txt'), 'three')
    await writeFile(join(cwd, 'b.txt'), 'new')
    const users = sessions.events(id).flatMap((e) => (e.kind === 'user' ? [e.id] : []))
    const second = users[1] ?? ''

    const preview = await sessions.branchPreview(id, second)
    expect(preview.context).toBe('forked')
    expect(preview.files).toMatchObject({ state: 'restorable', changes: { modified: ['a.txt'], added: ['b.txt'], deleted: [] } })

    const result = await sessions.branch(id, { userId: second, action: 'rewind', files: 'restore' })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('two')
    await expect(readFile(join(cwd, 'b.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(result.session.branch).toMatchObject({ filesRestored: true })
    expect(result.session.branch?.undoSnapshot).toMatch(/^[0-9a-f]{40,64}$/)
    expect(runtime.sessions.events(result.session.id).find((e) => e.kind === 'branch')).toMatchObject({ filesRestored: true })

    await sessions.undoBranchFiles(result.session.id)
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('three')
    expect(await readFile(join(cwd, 'b.txt'), 'utf8')).toBe('new')
    expect(sessions.get(result.session.id)?.branch?.undoSnapshot).toBeUndefined()
    await expect(sessions.undoBranchFiles(result.session.id)).rejects.toMatchObject({ code: 'bad-request' })
  })

  it('refuses the undo once the branch has moved on', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await writeFile(join(cwd, 'a.txt'), 'one')
    await (await sessions.prompt(id, 'pong')).done
    await writeFile(join(cwd, 'a.txt'), 'two')
    await (await sessions.prompt(id, 'pong again')).done
    const second = sessions.events(id).flatMap((e) => (e.kind === 'user' ? [e.id] : []))[1] ?? ''
    const result = await sessions.branch(id, { userId: second, action: 'edit', text: 'pong', files: 'restore' })
    await whenIdle(runtime, result.session.id)
    await expect(sessions.undoBranchFiles(result.session.id)).rejects.toMatchObject({ code: 'conflict' })
    expect(await readFile(join(cwd, 'a.txt'), 'utf8')).toBe('two')
  })

  it('says why a restore is not possible when the folder could not be snapshotted', async () => {
    const runtime = await start()
    const { sessions } = runtime
    const { id } = await sessions.create({ agent: 'fake', cwd: '/work' })
    await (await sessions.prompt(id, 'pong')).done
    const first = sessions.events(id).find((e) => e.kind === 'user')
    const userId = first?.kind === 'user' ? first.id : ''
    expect(await sessions.branchPreview(id, userId)).toMatchObject({ files: { state: 'unavailable' } })
    await expect(sessions.branch(id, { userId, action: 'rewind', files: 'restore' })).rejects.toMatchObject({ code: 'bad-request' })
  })
})

describe('the snapshot before a turn', () => {
  async function service(checkpoints: Checkpoints, snapshotWaitMs?: number) {
    const agents = await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } })
    const store = await SessionStore.open({ dir })
    return new SessionService({ store, agents, checkpoints, ...(snapshotWaitMs === undefined ? {} : { snapshotWaitMs }) })
  }

  const never: Checkpoints = {
    snapshot: () => new Promise<SnapshotResult>(() => undefined),
    preview: () => Promise.resolve({ state: 'unavailable', why: 'stub' }),
    restore: () => Promise.reject(new Error('stub')),
    forget: () => Promise.resolve(),
  }

  it('does not hold the turn longer than the wait: the agent answers and the event says the folder was too slow', async () => {
    const sessions = await service(never, 50)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong')).done
    const events = sessions.events(id)
    expect(events.find((e) => e.kind === 'checkpoint')).toMatchObject({ snapshot: null, why: 'the folder took too long to snapshot before the turn started' })
    expect(events.findLast((e) => e.kind === 'assistant')).toMatchObject({ text: 'pong' })
    await sessions.close()
  })

  it('skips the send when Stop comes while the snapshot is still being taken, and appends nothing after the closing status', async () => {
    const slow: Checkpoints = { ...never, snapshot: () => new Promise<SnapshotResult>((resolve) => setTimeout(resolve, 300, { ok: true, snapshot: 'a'.repeat(40) })) }
    const sessions = await service(slow, 5_000)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    const turn = await sessions.prompt(id, 'pong')
    await sessions.cancel(id)
    expect((await turn.done).kind).toBe('stopped')
    await new Promise((resolve) => setTimeout(resolve, 400))
    const events = sessions.events(id)
    expect(events.map((e) => e.kind)).toEqual(['user', 'status', 'status'])
    expect(events.at(-1)).toMatchObject({ kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } })
    expect(sessions.get(id)?.status).toBe('idle')
    await (await sessions.prompt(id, 'recall')).done
    expect(sessions.events(id).findLast((e) => e.kind === 'assistant')).toMatchObject({ text: 'recalled 1: [1] recall' })
    await sessions.close()
  })

  it('refuses a file restore when the snapshot at that message could not be taken, and says why', async () => {
    const failing: Checkpoints = { ...never, snapshot: () => Promise.resolve({ ok: false, why: 'git is not installed' }) }
    const sessions = await service(failing)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong')).done
    const first = sessions.events(id).find((e) => e.kind === 'user')
    const userId = first?.kind === 'user' ? first.id : ''
    await expect(sessions.branch(id, { userId, action: 'rewind', files: 'restore' })).rejects.toMatchObject({ code: 'bad-request', message: expect.stringContaining('git is not installed') as unknown })
    await sessions.close()
  })

  it('takes no snapshot for a message an agent or a service sent', async () => {
    let taken = 0
    const counting: Checkpoints = { ...never, snapshot: () => { taken += 1; return Promise.resolve({ ok: true, snapshot: 'b'.repeat(40) }) } }
    const sessions = await service(counting)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong', 'review', 'skill-review')).done
    expect(taken).toBe(0)
    await (await sessions.prompt(id, 'pong')).done
    expect(taken).toBe(1)
    await sessions.close()
  })

  it('previews fresh before the first message and replayed for an agent that cannot cut its memory', async () => {
    const runtime = await start({ MISHU_FAKE_FORK: '1', MISHU_DEV_FAKE_MODES: '1' })
    const { id, users } = await say3(runtime, 'opencode')
    expect((await runtime.sessions.branchPreview(id, users[0]?.id ?? '')).context).toBe('fresh')
    expect((await runtime.sessions.branchPreview(id, users[2]?.id ?? '')).context).toBe('replayed')
    const native = await start()
    const other = await say3(native)
    expect((await native.sessions.branchPreview(other.id, other.users[2]?.id ?? '')).context).toBe('forked')
  })

  it('forgets the snapshots of a session when it is deleted', async () => {
    const forgotten: string[] = []
    const watching: Checkpoints = { ...never, snapshot: () => Promise.resolve({ ok: true, snapshot: 'c'.repeat(40) }), forget: (sessionId) => { forgotten.push(sessionId); return Promise.resolve() } }
    const sessions = await service(watching)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong')).done
    await sessions.delete(id)
    expect(forgotten).toEqual([id])
    await sessions.close()
  })

  it('hands the cleanup the snapshots and session folders it still reaches, and nothing of a deleted session', async () => {
    const requests: CleanupRequest[] = []
    const cleaning: Checkpoints = {
      ...never,
      snapshot: () => Promise.resolve({ ok: true, snapshot: 'd'.repeat(40) }),
      cleanup: (request) => {
        requests.push(request)
        return Promise.resolve({ folders: 0, removedFolders: 0, keptSnapshots: 0, bytesBefore: 0, bytesAfter: 0, stopped: false, problems: [] })
      },
    }
    const sessions = await service(cleaning)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong')).done
    await sessions.cleanupCheckpoints()
    expect([...(requests[0]?.snapshots ?? [])]).toEqual(['d'.repeat(40)])
    expect([...(requests[0]?.sessions ?? [])]).toEqual([id])
    expect(requests[0]?.folders).toEqual([cwd])
    await sessions.delete(id)
    await sessions.cleanupCheckpoints()
    expect(requests[1]?.snapshots.size).toBe(0)
    await sessions.close()
  })

  it('does not clean while a turn is open, and asks the cleanup to stop when one opens', async () => {
    let asked: (() => boolean) | undefined
    const cleaning: Checkpoints = {
      ...never,
      snapshot: () => new Promise<SnapshotResult>((resolve) => setTimeout(resolve, 200, { ok: true, snapshot: 'e'.repeat(40) })),
      cleanup: (request) => {
        asked = request.yieldIf
        return Promise.resolve({ folders: 0, removedFolders: 0, keptSnapshots: 0, bytesBefore: 0, bytesAfter: 0, stopped: false, problems: [] })
      },
    }
    const sessions = await service(cleaning, 5_000)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    expect(await sessions.cleanupCheckpoints()).toBeDefined()
    expect(asked?.()).toBe(false)
    const turn = await sessions.prompt(id, 'pong')
    expect(asked?.()).toBe(true)
    expect(await sessions.cleanupCheckpoints()).toBeUndefined()
    await turn.done
    await sessions.close()
  })

  it('writes no checkpoint event for a folder that is refused, so a folder such as /tmp adds nothing to the log', async () => {
    const refusing: Checkpoints = { ...never, snapshot: () => Promise.resolve({ ok: false, why: 'too broad', refused: true }) }
    const sessions = await service(refusing)
    const { id } = await sessions.create({ agent: 'fake', cwd })
    await (await sessions.prompt(id, 'pong')).done
    expect(sessions.events(id).some((e) => e.kind === 'checkpoint')).toBe(false)
    await sessions.close()
  })
})
