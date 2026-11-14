import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { git, makeUpstream, skillFile } from './git-fixture.ts'
import type { Upstream } from './git-fixture.ts'
import { removeDir, startRig, waitFor, writeText } from './helpers.ts'
import type { Rig } from './helpers.ts'

const rigs: Rig[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const rig of rigs.splice(0)) {
    await rig.stop()
    await removeDir(rig.dir)
  }
})

const FILES = {
  'skills/paper-orchestra/SKILL.md': skillFile('paper-orchestra', 'Orchestra v1.'),
  'skills/scholar-peer/SKILL.md': skillFile('scholar-peer', 'Peer v1.'),
}

async function rig(options: Parameters<typeof startRig>[0] = {}): Promise<{ r: Rig; upstream: Upstream; clone: string }> {
  const r = await startRig(options)
  rigs.push(r)
  await r.review.update({ threshold: 2 })
  const upstream = await makeUpstream(join(r.dir, 'remote'), FILES)
  return { r, upstream, clone: join(r.dir, 'skill-sources', 'upstream') }
}

const newSession = async (r: Rig): Promise<string> => (await r.sessions.create({ agent: 'fake', cwd: '/work' })).id

async function review(r: Rig, session: string): Promise<void> {
  const before = r.review.log().length
  await (await r.sessions.prompt(session, 'tools 3')).done
  await waitFor(() => r.review.log().length === before + 1, 'the review')
  await waitFor(() => r.review.state().running === null, 'the runner to be free')
}

function reviewPrompts(r: Rig): string[] {
  const prompts: string[] = []
  const prompt = r.sessions.prompt.bind(r.sessions)
  vi.spyOn(r.sessions, 'prompt').mockImplementation((id, text, display, origin) => {
    if (origin === 'skill-review') prompts.push(text)
    return prompt(id, text, display, origin)
  })
  return prompts
}

const writeRegistry = (r: Rig, entries: Record<string, { created_by: string; auto_update?: boolean }>) =>
  writeText(join(r.dir, 'home', '.claude', 'state', 'skill-provenance.json'), JSON.stringify(entries))

describe('skills from a source in the library', () => {
  it('shows them as read-only skills of the source and links them into the Claude and Codex folders', async () => {
    const { r, upstream, clone } = await rig()

    await r.review.addSource({ url: upstream.bare, name: 'upstream' })

    expect(await r.review.skills()).toMatchObject([
      { name: 'paper-orchestra', owner: 'user', autoUpdate: false, ownerFrom: 'source', source: 'upstream', adoptedFrom: expect.stringContaining('skill-sources') as string },
      { name: 'scholar-peer', owner: 'user', autoUpdate: false, ownerFrom: 'source', source: 'upstream' },
    ])
    for (const folder of [r.claudeSkills, r.agentsSkills]) {
      expect((await readdir(folder)).sort()).toEqual(['paper-orchestra', 'scholar-peer'])
      expect(await readFile(join(folder, 'scholar-peer', 'SKILL.md'), 'utf8')).toBe(skillFile('scholar-peer', 'Peer v1.'))
    }
    expect(await git(clone, 'status', '--porcelain')).toBe('')
  })

  it('takes an upstream edit and an upstream removal through to both agent folders', async () => {
    const { r, upstream } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    await upstream.commit({ 'skills/scholar-peer': null, 'skills/paper-orchestra/SKILL.md': skillFile('paper-orchestra', 'Orchestra v2.') })

    await r.review.syncSource('upstream')

    for (const folder of [r.claudeSkills, r.agentsSkills]) {
      expect(await readdir(folder)).toEqual(['paper-orchestra'])
      expect(await readFile(join(folder, 'paper-orchestra', 'SKILL.md'), 'utf8')).toBe(skillFile('paper-orchestra', 'Orchestra v2.'))
    }
  })

  it('removes the links from the agent folders with the source', async () => {
    const { r, upstream, clone } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })

    await r.review.removeSource('upstream')

    expect(await readdir(r.claudeSkills)).toEqual([])
    expect(await readdir(r.agentsSkills)).toEqual([])
    expect(await readdir(r.library)).toEqual([])
    expect(await lstat(clone).catch(() => null)).toBeNull()
  })

  it('refuses to release a source skill, since the next sync would link it again', async () => {
    const { r, upstream } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })

    await expect(r.review.release('scholar-peer')).rejects.toThrow('comes from the skill source upstream. Remove the source to stop using it')
    expect((await readdir(r.library)).sort()).toEqual(['paper-orchestra', 'scholar-peer'])
  })

  it('refuses to flip auto-update for a source skill', async () => {
    const { r, upstream } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })

    await expect(r.review.setAutoUpdate('scholar-peer', true)).rejects.toThrow('comes from the skill source upstream and is read-only')
  })

  it('keeps a source skill read-only whatever the registries say', async () => {
    const { r, upstream } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    await writeRegistry(r, { 'scholar-peer': { created_by: 'agent', auto_update: true } })
    await r.review.setAutoUpdate('paper-orchestra', true).catch(() => undefined)

    expect((await r.review.skills())[1]).toMatchObject({ name: 'scholar-peer', owner: 'user', autoUpdate: false, ownerFrom: 'source' })
  })
})

describe('a review of a source skill', () => {
  it('names the source skills as read-only in the prompt and leaves the clone untouched when the agent writes to one anyway', async () => {
    const { r, upstream, clone } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    await writeRegistry(r, { 'scholar-peer': { created_by: 'agent', auto_update: true } })
    const head = await git(clone, 'rev-parse', 'HEAD')
    const prompts = reviewPrompts(r)
    await r.plan([
      { path: join(r.library, 'scholar-peer', 'SKILL.md'), content: 'the agent rewrote this\n' },
      { path: join(r.library, 'scholar-peer', 'references', 'extra.md'), content: 'a new file\n' },
    ])

    await review(r, await newSession(r))

    expect(prompts[0]).toContain('Synced from a git source, read-only: paper-orchestra, scholar-peer. Mishu pulls these from upstream and never pushes.')
    expect(prompts[0]).toContain('User-owned, read-only: none.')
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'proposed', skills: ['scholar-peer'] } })
    expect(await git(clone, 'status', '--porcelain')).toBe('')
    expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head)
    expect(await readFile(join(clone, 'skills', 'scholar-peer', 'SKILL.md'), 'utf8')).toBe(skillFile('scholar-peer', 'Peer v1.'))
    expect(await r.review.snapshots()).toEqual([])
  })

  it('refuses a fork review its write into a source skill, so the clone never even holds the edit', async () => {
    const { r, upstream, clone } = await rig({ fork: true })
    await r.review.update({ style: 'fork' })
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    await r.plan([{ path: join(r.library, 'scholar-peer', 'SKILL.md'), content: 'the agent rewrote this\n' }])

    await review(r, await newSession(r))

    expect(await readFile(join(clone, 'skills', 'scholar-peer', 'SKILL.md'), 'utf8')).toBe(skillFile('scholar-peer', 'Peer v1.'))
    expect(await git(clone, 'status', '--porcelain')).toBe('')
    expect(r.review.log()[0]?.outcome.kind).not.toBe('patched')
  })

  it('waits for a running review before it applies a pull, so the review is not blamed for the upstream change', async () => {
    const { r, upstream, clone } = await rig({ reviewDelayMs: 600 })
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    const session = await newSession(r)
    const turn = await r.sessions.prompt(session, 'tools 3')
    await turn.done
    await waitFor(() => r.review.state().running === session, 'the review to start')
    await upstream.commit({ 'skills/scholar-peer/SKILL.md': skillFile('scholar-peer', 'Peer v2.') })

    const syncing = r.review.syncSource('upstream')
    await new Promise((resolve) => setTimeout(resolve, 250))

    expect(r.review.state().running).toBe(session)
    expect(await readFile(join(clone, 'skills', 'scholar-peer', 'SKILL.md'), 'utf8')).toBe(skillFile('scholar-peer', 'Peer v1.'))
    await syncing
    await waitFor(() => r.review.log().length === 1, 'the review log')
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'nothing' } })
    expect(await readFile(join(clone, 'skills', 'scholar-peer', 'SKILL.md'), 'utf8')).toBe(skillFile('scholar-peer', 'Peer v2.'))
    expect(await git(clone, 'status', '--porcelain')).toBe('')
  })

  it('does not start a queued review while a pull is being applied', async () => {
    const { r, upstream } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    await upstream.commit({ 'skills/scholar-peer/SKILL.md': skillFile('scholar-peer', 'Peer v2.') })

    const syncing = r.review.syncSource('upstream')
    const turn = await r.sessions.prompt(await newSession(r), 'tools 3')
    await turn.done
    await syncing
    await waitFor(() => r.review.log().length === 1, 'the review log')

    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'nothing' } })
  })
})

describe('settings of the sources', () => {
  it('keeps the sync interval, six hours by default, and rejects a negative or absurd one', async () => {
    const { r } = await rig()
    expect(r.review.settings().sourceSyncHours).toBe(6)

    await r.review.update({ sourceSyncHours: 12 })
    expect(r.review.settings().sourceSyncHours).toBe(12)
    await r.review.update({ sourceSyncHours: 0 })
    expect(r.review.settings().sourceSyncHours).toBe(0)
    await expect(r.review.update({ sourceSyncHours: -1 })).rejects.toMatchObject({ code: 'bad-request' })
    await expect(r.review.update({ sourceSyncHours: 500 })).rejects.toMatchObject({ code: 'bad-request' })
  })

  it('tells the listener when a source changes', async () => {
    const { r, upstream } = await rig()
    const heard = vi.fn()
    r.review.subscribeSources(heard)

    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    await r.review.syncSource('upstream')

    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('syncs the sources when the server starts', async () => {
    const { r, upstream, clone } = await rig()
    await r.review.addSource({ url: upstream.bare, name: 'upstream' })
    const head = await upstream.commit({ 'skills/scholar-peer/SKILL.md': skillFile('scholar-peer', 'Peer v2.') })
    await r.stop()
    rigs.splice(rigs.indexOf(r), 1)

    const again = await startRig({ dir: r.dir })
    rigs.push(again)

    await vi.waitFor(async () => {
      expect(await git(clone, 'rev-parse', 'HEAD')).toBe(head)
    })
    await again.review.syncSource('upstream')
  })
})
