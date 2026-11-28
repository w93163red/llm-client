import { lstat, mkdir, readFile, readlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TranscriptEvent } from '@mishu/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { REVIEW_DISPLAY } from '../src/prompt.ts'
import { removeDir, seedSession, startRig, tempDir, waitFor, writeText } from './helpers.ts'
import type { Rig } from './helpers.ts'

const rigs: Rig[] = []
const dirs: string[] = []
const gates: (() => void)[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const open of gates.splice(0)) open()
  for (const rig of rigs.splice(0)) await rig.stop()
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

async function rig(options: Parameters<typeof startRig>[0] = {}): Promise<Rig> {
  const started = await startRig(options)
  rigs.push(started)
  dirs.push(started.dir)
  return started
}

async function say(r: Rig, id: string, text: string): Promise<void> {
  const turn = await r.sessions.prompt(id, text)
  await turn.done
}

async function newSession(r: Rig): Promise<string> {
  return (await r.sessions.create({ agent: 'fake', cwd: '/work' })).id
}

function gate(): { readonly opened: Promise<void>; readonly open: () => void } {
  let open = (): void => undefined
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  gates.push(open)
  return { opened, open }
}

function holdReviewTurn(r: Rig, session: string): () => void {
  const held = gate()
  const prompt = r.sessions.prompt.bind(r.sessions)
  vi.spyOn(r.sessions, 'prompt').mockImplementation(async (id, text, display, origin) => {
    if (id === session && origin === 'skill-review') await held.opened
    return prompt(id, text, display, origin)
  })
  return held.open
}

function holdSideTurnStart(r: Rig): () => void {
  const held = gate()
  const sideTurn = r.sessions.sideTurn.bind(r.sessions)
  vi.spyOn(r.sessions, 'sideTurn').mockImplementation(async (id, options) => {
    await held.opened
    return sideTurn(id, options)
  })
  return held.open
}

function holdSideTurns(r: Rig, cancel?: () => Promise<void>): () => void {
  const held = gate()
  const sideTurn = r.sessions.sideTurn.bind(r.sessions)
  vi.spyOn(r.sessions, 'sideTurn').mockImplementation(async (id, options) => {
    const side = await sideTurn(id, options)
    return { forked: side.forked, events: side.events, cancel: cancel ?? (() => side.cancel()), done: held.opened.then(() => side.done) }
  })
  return held.open
}

function holdFirstReviewTurnOpen(r: Rig): () => Promise<void> {
  const sideTurn = r.sessions.sideTurn.bind(r.sessions)
  let calls = 0
  let events: readonly TranscriptEvent[] = []
  vi.spyOn(r.sessions, 'sideTurn').mockImplementation(async (id, options) => {
    if (calls++ > 0) return sideTurn(id, options)
    const side = await sideTurn(id, { ...options, prompt: 'ask after-stop wait' })
    events = side.events
    return side
  })
  return () => waitFor(() => events.some((e) => e.kind === 'assistant.delta'), 'the agent to start the review turn')
}

async function permissionRequest(r: Rig, id: string): Promise<string> {
  let requestId: string | undefined
  await waitFor(() => {
    const request = r.sessions.events(id).find((e) => e.kind === 'permission.request')
    requestId = request?.kind === 'permission.request' ? request.requestId : undefined
    return requestId !== undefined
  }, 'the permission request')
  if (requestId === undefined) throw new Error('no permission request')
  return requestId
}

async function settled(r: Rig): Promise<void> {
  await waitFor(() => r.review.state().running === null && r.review.state().queued.length === 0, 'the reviewer to settle')
}

const reviewRows = (r: Rig, id: string) => r.sessions.events(id).filter((e) => e.kind === 'user' && e.origin === 'skill-review')

describe('counting tool calls', () => {
  it('counts every tool call of the session across turns', async () => {
    const r = await rig()
    const id = await newSession(r)
    await say(r, id, 'tools 4')
    await say(r, id, 'pong')
    await say(r, id, 'tools 3')
    expect(r.review.toolCalls(id)).toBe(7)
  })

  it('keeps counting from the stored transcript after a restart', async () => {
    const first = await rig()
    const id = await newSession(first)
    await say(first, id, 'tools 6')
    await first.stop()
    rigs.splice(rigs.indexOf(first), 1)

    const second = await rig({ dir: first.dir })
    expect(second.review.toolCalls(id)).toBe(6)
  })
})

describe('trigger threshold', () => {
  it('runs one inline review once the count reaches the threshold and not before', async () => {
    const r = await rig()
    await r.review.update({ threshold: 5, style: 'inline' })
    const id = await newSession(r)

    await say(r, id, 'tools 4')
    await settled(r)
    expect(r.review.log()).toEqual([])

    await say(r, id, 'tools 1')
    await waitFor(() => r.review.log().length === 1, 'the review')
    const [entry] = r.review.log()
    expect(entry).toMatchObject({ session: id, toolCalls: 5, style: 'inline', outcome: { kind: 'nothing', skills: [] }, line: 'Skill review: nothing saved', reply: 'Nothing worth saving.' })
    expect(reviewRows(r, id)).toHaveLength(1)
    expect(reviewRows(r, id)[0]).toMatchObject({ origin: 'skill-review' })
    expect(r.review.toolCalls(id)).toBe(0)
  })

  it('does not mistake a message the user types with the review heading for a review turn', async () => {
    const r = await rig()
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await say(r, id, REVIEW_DISPLAY)

    expect(r.review.toolCalls(id)).toBe(3)
  })

  it('uses 15 as the default threshold', async () => {
    const r = await rig()
    expect(r.review.settings().threshold).toBe(15)
    const id = await newSession(r)
    await say(r, id, 'tools 14')
    await settled(r)
    expect(r.review.log()).toEqual([])
    await say(r, id, 'tools 1')
    await waitFor(() => r.review.log().length === 1, 'the review')
  })

  it('does not review when the master switch is off', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2, enabled: false })
    const id = await newSession(r)
    await say(r, id, 'tools 5')
    await settled(r)
    expect(r.review.log()).toEqual([])
  })
})

describe('reset on a skill write', () => {
  it('starts counting again after the agent writes into the library', async () => {
    const r = await rig()
    await r.review.update({ threshold: 5 })
    const id = await newSession(r)

    await say(r, id, 'tools 4')
    await say(r, id, `writeskill ${join(r.library, 'notes', 'SKILL.md')}`)
    expect(r.review.toolCalls(id)).toBe(0)
    await say(r, id, 'tools 4')
    await settled(r)

    expect(r.review.toolCalls(id)).toBe(4)
    expect(r.review.log()).toEqual([])
  })

  it('does not reset when the agent writes a file outside the library', async () => {
    const r = await rig()
    const id = await newSession(r)
    await say(r, id, 'tools 3')
    await say(r, id, `writeskill ${join(r.dir, 'other-skills', 'x', 'SKILL.md')}`)
    expect(r.review.toolCalls(id)).toBe(4)
  })
})

describe('never twice in one turn', () => {
  it('runs one review although the review turn itself makes tool calls', async () => {
    const r = await rig({ reviewSteps: 5 })
    await r.review.update({ threshold: 3 })
    await r.plan([{ path: join(r.library, 'a', 'SKILL.md'), content: '---\nname: a\n---\nbody\n' }])
    const id = await newSession(r)

    await say(r, id, 'tools 5')
    await waitFor(() => r.review.log().length === 1, 'the review')
    await say(r, id, 'pong')
    await settled(r)

    expect(r.review.log()).toHaveLength(1)
    expect(reviewRows(r, id)).toHaveLength(1)
  })

  it('queues one job for a session that ends several due turns while another review runs', async () => {
    const r = await rig({ fork: true })
    const release = holdSideTurns(r)
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    const first = await newSession(r)
    const second = await newSession(r)

    await say(r, first, 'tools 3')
    await waitFor(() => r.review.state().running === first, 'the first review to start')
    await say(r, second, 'tools 3')
    await say(r, second, 'tools 3')
    expect(r.review.state().queued.map((q) => q.session)).toEqual([second])

    release()
    await waitFor(() => r.review.log().length === 2, 'both reviews')
    await settled(r)
    expect(r.review.log().map((e) => e.session)).toEqual([first, second])
    expect(r.review.log()[1]?.toolCalls).toBe(6)
  })
})

describe('wait until idle', () => {
  it('holds a fork review while another session works and runs it after that session finishes', async () => {
    const r = await rig({ fork: true })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: true })
    const busy = await newSession(r)
    const worker = await newSession(r)

    const edit = await r.sessions.prompt(busy, 'edit')
    const requestId = await permissionRequest(r, busy)
    await say(r, worker, 'tools 3')
    expect(r.review.state()).toMatchObject({ running: null, queued: [{ session: worker }] })
    expect(r.review.log()).toEqual([])

    r.sessions.answerPermission(busy, requestId, 'allow_once')
    await edit.done
    await waitFor(() => r.review.log().length === 1, 'the queued review')
    expect(r.review.log()[0]).toMatchObject({ session: worker, style: 'fork' })
    expect(r.review.state().queued).toEqual([])
  })

  it('runs the review anyway once the fallback time has passed', async () => {
    const fallbackMs = 300
    const r = await rig({ fork: true, idleFallbackMs: fallbackMs })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: true })
    const busy = await newSession(r)
    const worker = await newSession(r)

    await r.sessions.prompt(busy, 'edit')
    await permissionRequest(r, busy)
    const queuedAt = Date.now()
    await say(r, worker, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the fallback review')

    expect(Date.now() - queuedAt).toBeGreaterThanOrEqual(fallbackMs)
    expect(r.sessions.get(busy)?.status).toBe('needs-permission')
  })

  it('does not wait when the switch is off', async () => {
    const r = await rig({ fork: true })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    const busy = await newSession(r)
    const worker = await newSession(r)
    await r.sessions.prompt(busy, 'edit')
    await permissionRequest(r, busy)
    await say(r, worker, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.sessions.get(busy)?.status).toBe('needs-permission')
  })
})

describe('inline or fork', () => {
  it('forks when the agent advertises session/fork and keeps the review out of the transcript', async () => {
    const r = await rig({ fork: true })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    await r.plan([{ path: join(r.library, 'a', 'SKILL.md'), content: '---\nname: a\n---\nbody\n' }])
    const id = await newSession(r)
    const before = r.sessions.events(id).length

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')

    expect(r.review.log()[0]).toMatchObject({ style: 'fork', outcome: { kind: 'saved', skills: ['a'] } })
    expect(reviewRows(r, id)).toEqual([])
    expect(r.sessions.events(id).some((e) => e.kind === 'user' && e.text.includes('[skill-review]'))).toBe(false)
    expect(r.sessions.events(id).length - before).toBeGreaterThan(0)
    expect(await readFile(join(r.library, 'a', 'SKILL.md'), 'utf8')).toBe('---\nname: a\n---\nbody\n')
  })

  it('starts a fresh session with a digest when the agent cannot fork', async () => {
    const r = await rig({ fork: false })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')

    expect(r.review.log()[0]).toMatchObject({ style: 'fresh', outcome: { kind: 'nothing' } })
    expect(reviewRows(r, id)).toEqual([])
  })

  it('stays inline when asked to, even if the agent can fork', async () => {
    const r = await rig({ fork: true })
    await r.review.update({ threshold: 2, style: 'inline' })
    const id = await newSession(r)
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.review.log()[0]).toMatchObject({ style: 'inline' })
    expect(reviewRows(r, id)).toHaveLength(1)
  })

  it('cancels a fork review when the user sends a new message, then reviews at the next turn end', async () => {
    const r = await rig({ fork: true })
    const agentStarted = holdFirstReviewTurnOpen(r)
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    await r.plan([{ path: join(r.library, 'a', 'SKILL.md'), content: 'x\n' }])
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await agentStarted()
    await say(r, id, 'pong')
    await waitFor(() => r.review.log().length === 2, 'the cancelled review and the review after it')

    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'cancelled' }, line: 'Skill review: cancelled' })
    expect(r.review.log()[1]).toMatchObject({ outcome: { kind: 'saved', skills: ['a'] }, toolCalls: 3 })
  })
})

describe('a user message before an inline review starts its turn', () => {
  it('cancels the review instead of running its turn after the message, and the log says so', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2, style: 'inline', waitUntilIdle: false })
    await r.plan([{ path: join(r.library, 'a', 'SKILL.md'), content: 'x\n' }])
    const id = await newSession(r)
    let spoke = false
    const stop = r.sessions.observe((sessionId, events) => {
      if (sessionId !== id || spoke || !events.some((e) => e.kind === 'status' && e.status.state === 'idle')) return
      spoke = true
      void r.sessions.prompt(id, 'pong')
    })
    const reviewTurnsAtFirstEntry: number[] = []
    r.review.subscribe(() => reviewTurnsAtFirstEntry.push(reviewRows(r, id).length))

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 2, 'the cancelled review and the one the message made due')
    stop()

    expect(r.review.log().map((entry) => entry.line)).toEqual(['Skill review: cancelled', 'Skill review: saved a'])
    expect(reviewTurnsAtFirstEntry[0]).toBe(0)
  })
})

describe('closing the reviewer before a fork review starts its turn', () => {
  it('cancels the side turn that is sent afterwards, so its skill edits never land', async () => {
    const r = await rig({ fork: true, reviewDelayMs: 600_000 })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    await r.plan([{ path: join(r.library, 'a', 'SKILL.md'), content: 'x\n' }])
    const id = await newSession(r)
    const openSideTurn = holdSideTurnStart(r)
    let closed: Promise<void> | undefined
    const stop = r.sessions.observe((sessionId, events) => {
      if (sessionId !== id || closed !== undefined || !events.some((e) => e.kind === 'status' && e.status.state === 'idle')) return
      closed = r.host.dispose()
    })

    await say(r, id, 'tools 3')
    await waitFor(() => closed !== undefined, 'the close')
    await closed
    await waitFor(() => r.sessions.get(id)?.status === 'closed', 'the agent to exit')
    openSideTurn()
    stop()
    await waitFor(() => r.review.log().length === 1, 'the review log entry')

    expect(r.review.log().map((entry) => entry.line)).toEqual(['Skill review: cancelled'])
    expect(await readFile(join(r.library, 'a', 'SKILL.md'), 'utf8').catch(() => 'absent')).toBe('absent')
  })
})

describe('a queued inline review whose session is working', () => {
  it('waits for the turn to end and then reviews the session once, with the turn included', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2, style: 'inline', waitUntilIdle: false })
    const other = await newSession(r)
    const id = await newSession(r)
    const release = holdReviewTurn(r, other)
    await say(r, other, 'tools 3')
    await waitFor(() => r.review.state().running === other, 'the review of the other session')
    await say(r, id, 'tools 3')
    await r.sessions.prompt(id, 'edit')
    const requestId = await permissionRequest(r, id)
    const unsubscribe = r.review.subscribe((entry) => {
      if (entry.session === other) r.sessions.answerPermission(id, requestId, 'allow_once')
    })

    release()
    await waitFor(() => r.review.log().some((entry) => entry.session === id), 'the review of the working session')
    await settled(r)
    unsubscribe()

    expect(r.review.log().filter((entry) => entry.session === id).map((entry) => entry.toolCalls)).toEqual([4])
  })
})

describe('a review the agent cancelled itself', () => {
  it('logs it as cancelled and counts its tool calls again at the next turn end', async () => {
    const r = await rig({ fork: true, reviewRefuses: true })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the refused review')
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'cancelled' }, toolCalls: 3 })

    await say(r, id, 'pong')
    await waitFor(() => r.review.log().length === 2, 'the review after the refusal')
    expect(r.review.log()[1]).toMatchObject({ outcome: { kind: 'cancelled' }, toolCalls: 3 })
  })
})

describe('counting tool calls after a review ends', () => {
  const failedTurn = { done: Promise.resolve({ kind: 'failed' as const, message: 'boom' }) }

  it('counts the tool calls of a failed fork review again at the next turn end', async () => {
    const r = await rig({ fork: true })
    const sideTurn = r.sessions.sideTurn.bind(r.sessions)
    vi.spyOn(r.sessions, 'sideTurn').mockImplementation(async (id, options) => ({ ...(await sideTurn(id, options)), ...failedTurn }))
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the failed review')
    await say(r, id, 'pong')
    await waitFor(() => r.review.log().length === 2, 'the review after the failure')

    expect(r.review.log().map((entry) => entry.toolCalls)).toEqual([3, 3])
  })

  it('counts the tool calls of an inline review whose agent crashed again at the next turn end', async () => {
    const r = await rig()
    await r.review.update({ threshold: 3, style: 'inline', waitUntilIdle: false, prompt: 'crash {toolCalls}' })
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the failed review')
    expect(r.review.log()[0]?.line).toMatch(/^Skill review: failed \(/)
    expect(r.review.toolCalls(id)).toBe(3)

    await r.review.update({ prompt: 'Review {toolCalls}' })
    await say(r, id, 'pong')
    await waitFor(() => r.review.log().length === 2, 'the review after the crash')

    expect(r.review.log().map((entry) => ({ line: entry.line, toolCalls: entry.toolCalls }))).toEqual([
      { line: expect.stringMatching(/^Skill review: failed \(/) as string, toolCalls: 3 },
      { line: 'Skill review: nothing saved', toolCalls: 3 },
    ])
  })

  it('does not count the tool calls of a finished fork review again', async () => {
    const r = await rig({ fork: true })
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    await say(r, id, 'pong')
    await settled(r)

    expect(r.review.log()).toHaveLength(1)
  })
})

describe('a user message while a finished review is written to the log', () => {
  it('does not give the review its tool calls back, so the same work is not reviewed twice', async () => {
    const r = await rig()
    await r.review.update({ threshold: 3, style: 'inline', waitUntilIdle: false })
    const id = await newSession(r)
    let spoke = false
    const stop = r.sessions.observe((sessionId, events) => {
      const reviewTurnEnded = events.some((e) => e.kind === 'status' && e.status.state === 'idle') && reviewRows(r, id).length > 0
      if (sessionId !== id || !reviewTurnEnded || spoke) return
      spoke = true
      setImmediate(() => void r.sessions.prompt(id, 'pong'))
    })

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    await waitFor(() => r.sessions.get(id)?.status === 'idle' && r.sessions.events(id).some((e) => e.kind === 'assistant' && e.text === 'pong'), 'the pong turn')
    stop()
    await settled(r)

    expect(r.review.log().map((entry) => ({ line: entry.line, toolCalls: entry.toolCalls }))).toEqual([{ line: 'Skill review: nothing saved', toolCalls: 3 }])
    expect(r.review.toolCalls(id)).toBe(0)
  })
})

describe('a cancel the agent refuses', () => {
  it('is reported as a problem and does not become an unhandled rejection', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const r = await rig({ fork: true })
    const release = holdSideTurns(r, () => Promise.reject(new Error('agent refused the cancel')))
    await r.review.update({ threshold: 2, style: 'fork', waitUntilIdle: false })
    await r.plan([{ path: join(r.library, 'a', 'SKILL.md'), content: 'x\n' }])
    const id = await newSession(r)

    await say(r, id, 'tools 3')
    await waitFor(() => r.review.state().running === id, 'the review to start')
    await say(r, id, 'pong')

    await waitFor(() => consoleError.mock.calls.length > 0, 'the problem report')
    expect(consoleError).toHaveBeenCalledWith('skill-review: could not cancel the review: agent refused the cancel')
    release()
    await waitFor(() => r.review.log().length === 2, 'the uncancelled review and the one the user message made due')
    expect(r.review.log().map((entry) => entry.outcome.kind)).toEqual(['cancelled', 'nothing'])
  })
})

describe('provenance and limits', () => {
  const skillMd = (body: string) => `---\nname: s\ndescription: d\n---\n${body}\n`

  it('creates agent-owned skills and later patches them', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2 })
    const id = await newSession(r)
    const path = join(r.library, 'fresh', 'SKILL.md')

    await r.plan([{ path, content: skillMd('one') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the first review')
    await r.plan([{ path, content: skillMd('one\ntwo') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 2, 'the second review')

    expect(r.review.log().map((e) => e.line)).toEqual(['Skill review: saved fresh', 'Skill review: patched fresh'])
    expect(await r.review.skills()).toMatchObject([{ name: 'fresh', owner: 'agent', autoUpdate: true }])
  })

  it('links a skill it creates into the folders Claude Code, Codex and Pi read, and keeps the link after a patch', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2 })
    const id = await newSession(r)
    const path = join(r.library, 'fresh', 'SKILL.md')

    await r.plan([{ path, content: skillMd('one') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')

    for (const folder of [r.claudeSkills, r.agentsSkills, r.piSkills]) {
      expect(await readlink(join(folder, 'fresh'))).toBe(join(r.library, 'fresh'))
      expect(await readFile(join(folder, 'fresh', 'SKILL.md'), 'utf8')).toContain('one')
    }
    expect(await r.review.skills()).toMatchObject([{ name: 'fresh', blockedIn: [] }])
  })

  it('leaves a skill of the user alone when it has the same name as a new one, and says so in the skill list', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2 })
    const id = await newSession(r)
    await mkdir(join(r.claudeSkills, 'fresh'), { recursive: true })
    await writeFile(join(r.claudeSkills, 'fresh', 'SKILL.md'), 'mine\n')

    await r.plan([{ path: join(r.library, 'fresh', 'SKILL.md'), content: skillMd('one') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')

    expect(await readFile(join(r.claudeSkills, 'fresh', 'SKILL.md'), 'utf8')).toBe('mine\n')
    expect((await lstat(join(r.claudeSkills, 'fresh'))).isSymbolicLink()).toBe(false)
    expect((await lstat(join(r.agentsSkills, 'fresh'))).isSymbolicLink()).toBe(true)
    expect(await r.review.skills()).toMatchObject([{ name: 'fresh', blockedIn: [r.claudeSkills] }])
  })

  it('undoes a patch to a user-owned skill, keeps the proposal, and allows it after auto-update is on', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2 })
    const path = join(r.library, 'mine', 'SKILL.md')
    await writeText(path, skillMd('original'))
    const id = await newSession(r)

    await r.plan([{ path, content: skillMd('changed by the agent') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the first review')
    const [first] = r.review.log()
    expect(first).toMatchObject({ outcome: { kind: 'proposed', skills: ['mine'] }, line: 'Skill review: proposed a change to mine' })
    expect(await readFile(path, 'utf8')).toBe(skillMd('original'))
    expect(await readFile(join(first?.proposals ?? '', 'mine', 'SKILL.md'), 'utf8')).toBe(skillMd('changed by the agent'))

    await r.review.setAutoUpdate('mine', true)
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 2, 'the second review')
    expect(r.review.log()[1]).toMatchObject({ outcome: { kind: 'patched', skills: ['mine'] } })
    expect(await readFile(path, 'utf8')).toBe(skillMd('changed by the agent'))
    expect(await r.review.skills()).toMatchObject([{ name: 'mine', owner: 'user', autoUpdate: true }])

    await r.review.setAutoUpdate('mine', false)
    await r.plan([{ path, content: skillMd('changed again') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 3, 'the third review')
    expect(r.review.log()[2]).toMatchObject({ outcome: { kind: 'proposed', skills: ['mine'] } })
    expect(await readFile(path, 'utf8')).toBe(skillMd('changed by the agent'))
  })

  it('refuses a body over the limit and lets an oversized file shrink', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2, bodyLimit: 1000 })
    const id = await newSession(r)
    const path = join(r.library, 'big', 'SKILL.md')

    await r.plan([{ path, content: skillMd('a'.repeat(1500)) }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the over-limit review')
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'blocked', skills: ['big'] } })
    await expect(readFile(path, 'utf8')).rejects.toThrow()

    await writeText(path, skillMd('b'.repeat(1500)))
    await r.review.setAutoUpdate('big', true)
    await r.plan([{ path, content: skillMd('b'.repeat(1200)) }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 2, 'the shrinking review')
    expect(r.review.log()[1]).toMatchObject({ outcome: { kind: 'patched', skills: ['big'] } })

    await r.plan([{ path, content: skillMd('b'.repeat(1300)) }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 3, 'the growing review')
    expect(r.review.log()[2]?.outcome.kind).toBe('blocked')
    expect(await readFile(path, 'utf8')).toBe(skillMd('b'.repeat(1200)))
  })

  it('refuses a references file over its limit', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2, refsLimit: 2000 })
    const id = await newSession(r)
    await r.plan([{ path: join(r.library, 'withrefs', 'references', 'topic.md'), content: 'r'.repeat(2500) }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.review.log()[0]?.outcome.kind).toBe('blocked')
  })

  it('refuses a skill whose folder name is not kebab-case', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2 })
    const id = await newSession(r)
    await r.plan([{ path: join(r.library, 'Bad Name', 'SKILL.md'), content: skillMd('x') }])
    await say(r, id, 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.review.log()[0]?.outcome.kind).toBe('blocked')
    expect(await r.review.skills()).toEqual([])
  })
})

describe('which sessions are reviewed', () => {
  async function seeded(): Promise<Rig> {
    const dir = await tempDir()
    dirs.push(dir)
    await seedSession(dir, { id: 'child', parent: 'main' })
    await seedSession(dir, { id: 'nightly', appMode: 'headless' })
    const r = await startRig({ dir })
    rigs.push(r)
    await r.review.update({ threshold: 2 })
    return r
  }

  it('skips subagent and non-interactive sessions by default', async () => {
    const r = await seeded()
    await say(r, 'child', 'tools 3')
    await say(r, 'nightly', 'tools 3')
    await settled(r)
    expect(r.review.log()).toEqual([])
    expect(r.review.toolCalls('child')).toBe(3)
  })

  it('reviews a subagent session once subagents are included', async () => {
    const r = await seeded()
    await r.review.update({ includeSubagents: true })
    await say(r, 'child', 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.review.log()[0]).toMatchObject({ session: 'child' })
  })

  it('reviews a headless session once skipping them is switched off', async () => {
    const r = await seeded()
    await r.review.update({ skipNonInteractive: false })
    await say(r, 'nightly', 'tools 3')
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.review.log()[0]).toMatchObject({ session: 'nightly' })
  })
})
