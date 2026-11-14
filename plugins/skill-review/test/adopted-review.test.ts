import { lstat, readFile, readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makePaperSkill, removeDir, startRig, waitFor, writeText } from './helpers.ts'
import type { Rig } from './helpers.ts'

const rigs: Rig[] = []

const dirs: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const rig of rigs.splice(0)) await rig.stop()
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

const VOICE = 'Short sentences. No hedging.\n'
const NEW_VOICE = 'Short sentences. No hedging. Never open with "In this paper".\n'

async function rig(options: Parameters<typeof startRig>[0] = {}): Promise<Rig> {
  const started = await startRig(options)
  rigs.push(started)
  dirs.push(started.dir)
  await started.review.update({ threshold: 2 })
  return started
}

const registryPath = (r: Rig) => join(r.dir, 'home', '.claude', 'state', 'skill-provenance.json')
const writeRegistry = (r: Rig, entries: Record<string, { created_by: string; auto_update?: boolean }>) => writeText(registryPath(r), JSON.stringify(entries))

async function adoptPaperSkill(r: Rig, name = 'paper-writing'): Promise<string> {
  const folder = await makePaperSkill(join(r.dir, 'zcode', name), {
    'SKILL.md': `---\nname: ${name}\ndescription: Write research papers in the author voice.\n---\nRead author_profile/voice.md first.\n`,
    'author_profile/voice.md': VOICE,
    'writing_checklists/intro.md': '- State the gap in the first paragraph.\n',
  })
  await r.review.adopt(folder, name)
  return folder
}

async function say(r: Rig, id: string, text: string): Promise<void> {
  await (await r.sessions.prompt(id, text)).done
}

async function review(r: Rig, session: string, text = 'tools 3'): Promise<void> {
  const before = r.review.log().length
  await say(r, session, text)
  await waitFor(() => r.review.log().length === before + 1, 'the review')
  await waitFor(() => r.review.state().running === null, 'the runner to be free')
}

const newSession = async (r: Rig): Promise<string> => (await r.sessions.create({ agent: 'fake', cwd: '/work' })).id

function reviewPrompts(r: Rig): string[] {
  const prompts: string[] = []
  const prompt = r.sessions.prompt.bind(r.sessions)
  vi.spyOn(r.sessions, 'prompt').mockImplementation((id, text, display, origin) => {
    if (origin === 'skill-review') prompts.push(text)
    return prompt(id, text, display, origin)
  })
  return prompts
}

const voice = (folder: string) => readFile(join(folder, 'author_profile', 'voice.md'), 'utf8')

describe('ownership merged from the user registry', () => {
  it('lets a review edit an adopted skill the user flagged auto_update, and says patched', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }])
    const id = await newSession(r)

    await review(r, id)

    expect(await voice(folder)).toBe(NEW_VOICE)
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'patched', skills: ['paper-writing'] }, line: 'Skill review: patched paper-writing' })
  })

  it('leaves an adopted skill the user owns without auto_update as it was, and proposes the change', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: false } })
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }])
    const id = await newSession(r)

    await review(r, id)

    expect(await voice(folder)).toBe(VOICE)
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'proposed', skills: ['paper-writing'] } })
    expect(await r.review.snapshots()).toEqual([])
  })

  it('treats a registry entry with no auto_update key as read-only', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user' } })
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }])

    await review(r, await newSession(r))

    expect(await voice(folder)).toBe(VOICE)
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'proposed' } })
  })

  it('keeps a skill that is in no registry read-only', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r, 'scratch-notes')
    await r.plan([{ path: join(r.library, 'scratch-notes', 'author_profile', 'voice.md'), content: NEW_VOICE }])
    const id = await newSession(r)

    await review(r, id)

    expect(await voice(folder)).toBe(VOICE)
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'proposed', skills: ['scratch-notes'] } })
  })

  it('lets an agent-owned entry of the user registry be patched with no auto_update key', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r, 'helper')
    await writeRegistry(r, { helper: { created_by: 'agent' } })
    await r.plan([{ path: join(r.library, 'helper', 'author_profile', 'voice.md'), content: NEW_VOICE }])
    const id = await newSession(r)

    await review(r, id)

    expect(await voice(folder)).toBe(NEW_VOICE)
  })

  it('reads the registry again at every review, so a change needs no restart', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }])
    const id = await newSession(r)
    await review(r, id)
    expect(await voice(folder)).toBe(VOICE)

    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await review(r, id)

    expect(await voice(folder)).toBe(NEW_VOICE)
  })

  it('lets the user registry win over the app own switch, and refuses to flip a skill the registry sets', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    await r.review.setAutoUpdate('paper-writing', true)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: false } })

    const [row] = await r.review.skills()
    expect(row).toMatchObject({ name: 'paper-writing', owner: 'user', autoUpdate: false, ownerFrom: 'user-registry' })
    await expect(r.review.setAutoUpdate('paper-writing', true)).rejects.toThrow('skill-provenance.json')
  })

  it('shows a skill that only the app knows as the app own', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    await r.review.setAutoUpdate('paper-writing', true)

    expect((await r.review.skills())[0]).toMatchObject({ owner: 'user', autoUpdate: true, ownerFrom: 'mishu' })
  })

  it('ignores a registry that is not valid JSON, an entry that is broken, and a registry turned off in settings', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    await writeText(registryPath(r), '{ nope')
    expect((await r.review.skills())[0]).toMatchObject({ owner: 'user', autoUpdate: false, ownerFrom: 'mishu' })

    await writeRegistry(r, { 'paper-writing': { created_by: 'robot' } })
    expect((await r.review.skills())[0]).toMatchObject({ ownerFrom: 'mishu' })

    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await r.review.update({ userRegistry: null })
    expect((await r.review.skills())[0]).toMatchObject({ autoUpdate: false, ownerFrom: 'mishu' })
  })

  it('names the owners of the merged registry in the review prompt', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    await adoptPaperSkill(r, 'helper')
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true }, helper: { created_by: 'agent', auto_update: true } })
    const prompts = reviewPrompts(r)

    await review(r, await newSession(r))

    expect(prompts[0]).toContain('Agent-owned: helper.')
    expect(prompts[0]).toContain('User-owned with auto-update: paper-writing.')
  })
})

describe('snapshot before an adopted skill is edited', () => {
  it('keeps the folder as it was before the review, with the session, and the edit stays in place', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }])
    const id = await newSession(r)

    await review(r, id)

    const [snapshot, ...rest] = await r.review.snapshots()
    expect(rest).toEqual([])
    expect(snapshot).toMatchObject({ skill: 'paper-writing', session: id, reason: 'review', files: 3 })
    const kept = join(r.dir, 'skill-snapshots', 'paper-writing', snapshot?.id ?? '', 'skill')
    expect(await readFile(join(kept, 'author_profile', 'voice.md'), 'utf8')).toBe(VOICE)
    expect(await voice(folder)).toBe(NEW_VOICE)
  })

  it('takes it once per session, before the first edit', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    const target = join(r.library, 'paper-writing', 'author_profile', 'voice.md')
    const id = await newSession(r)

    await r.plan([{ path: target, content: NEW_VOICE }])
    await review(r, id)
    await r.plan([{ path: target, content: `${NEW_VOICE}Second edit.\n` }])
    await review(r, id)

    expect(await voice(folder)).toBe(`${NEW_VOICE}Second edit.\n`)
    const snapshots = await r.review.snapshots()
    expect(snapshots).toHaveLength(1)
    expect(await readFile(join(r.dir, 'skill-snapshots', 'paper-writing', snapshots[0]?.id ?? '', 'skill', 'author_profile', 'voice.md'), 'utf8')).toBe(VOICE)
  })

  it('takes one more in another session', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    const target = join(r.library, 'paper-writing', 'author_profile', 'voice.md')

    await r.plan([{ path: target, content: NEW_VOICE }])
    await review(r, await newSession(r))
    await r.plan([{ path: target, content: `${NEW_VOICE}Second edit.\n` }])
    await review(r, await newSession(r))

    expect(await r.review.snapshots()).toHaveLength(2)
  })

  it('drops the copy when the review changed nothing', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await r.plan([])

    await review(r, await newSession(r))

    expect(await r.review.snapshots()).toEqual([])
  })

  it('restores the folder, and a second restore undoes the first', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }, { path: join(r.library, 'paper-writing', 'writing_checklists', 'results.md'), content: '- Report the numbers.\n' }])
    await review(r, await newSession(r))
    const [taken] = await r.review.snapshots()

    const { restored, backup } = await r.review.restore('paper-writing', taken?.id ?? '')

    expect(restored).toEqual(taken)
    expect(await voice(folder)).toBe(VOICE)
    await expect(lstat(join(folder, 'writing_checklists', 'results.md'))).rejects.toThrow('ENOENT')
    await r.review.restore('paper-writing', backup.id)
    expect(await voice(folder)).toBe(NEW_VOICE)
  })

  it('refuses to restore a skill that is not adopted and one that has no such snapshot', async () => {
    const r = await rig()
    await writeText(join(r.library, 'own', 'SKILL.md'), '---\nname: own\n---\nx\n')
    await expect(r.review.restore('own', '20261113T100000000Z')).rejects.toMatchObject({ code: 'bad-request' })
    await adoptPaperSkill(r)
    await expect(r.review.restore('paper-writing', '20261113T100000000Z')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('refuses to restore while a review is running', async () => {
    const r = await rig({ reviewDelayMs: 800 })
    await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await say(r, await newSession(r), 'tools 3')
    await waitFor(() => r.review.state().running !== null, 'the review to start')

    await expect(r.review.restore('paper-writing', '20261113T100000000Z')).rejects.toThrow('A review is running')
    await waitFor(() => r.review.state().running === null, 'the review to end')
  })

  it('does not review at all when the copy cannot be made, so the folder is never edited', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    await writeText(join(r.dir, 'skill-snapshots'), 'a file where the folder should be')
    await r.plan([{ path: join(r.library, 'paper-writing', 'author_profile', 'voice.md'), content: NEW_VOICE }])

    await review(r, await newSession(r))

    expect(await voice(folder)).toBe(VOICE)
    expect(r.review.log()[0]).toMatchObject({ outcome: { kind: 'failed' } })
    expect(r.review.log()[0]?.line).toContain('could not save a copy of an adopted skill')
  })
})

describe('a review of a writing session', () => {
  const WRITING = 'owns prose, voice and venue lessons'

  it.each([
    ['a .tex file is edited', (r: Rig) => `tools 1 writeskill ${join(r.dir, 'paper', 'main.tex')}`],
    ['a .bib file is edited', (r: Rig) => `tools 1 writeskill ${join(r.dir, 'paper', 'refs.bib')}`],
    ['the writing skill is named in a tool call', (r: Rig) => `tools 1 writeskill ${join(r.dir, 'drafts', 'paper-writing-notes', 'a.md')}`],
  ])('tells the agent that paper-writing owns the lessons when %s', async (_label, text) => {
    const r = await rig()
    await adoptPaperSkill(r)
    await writeRegistry(r, { 'paper-writing': { created_by: 'user', auto_update: true } })
    const prompts = reviewPrompts(r)
    const id = await newSession(r)

    await review(r, id, text(r))

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(`the paper-writing skill ${WRITING}`)
    expect(prompts[0]).toContain(`under ${join(r.library, 'paper-writing')}`)
    expect(prompts[0]).toContain('Mishu keeps a copy of the folder from before this review')
  })

  it('does not promise a copy of a folder it may not edit', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    const prompts = reviewPrompts(r)

    await review(r, await newSession(r), `tools 1 writeskill ${join(r.dir, 'paper', 'main.tex')}`)

    expect(prompts[0]).toContain(WRITING)
    expect(prompts[0]).toContain('User-owned, read-only: none.')
    expect(prompts[0]).not.toContain('Mishu keeps a copy')
  })

  it('does it when the user asks for the skill by name', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    const prompts = reviewPrompts(r)

    await review(r, await newSession(r), '/paper-writing tools 3')

    expect(prompts[0]).toContain(WRITING)
  })

  it('does not for a session that has nothing to do with writing papers', async () => {
    const r = await rig()
    await adoptPaperSkill(r)
    const prompts = reviewPrompts(r)

    await review(r, await newSession(r), 'tools 3 about writing a texture shader')

    expect(prompts[0]).not.toContain(WRITING)
  })

  it('does not when the setting is off or the skill is not in the library', async () => {
    const r = await rig()
    const prompts = reviewPrompts(r)
    const text = (r2: Rig) => `tools 1 writeskill ${join(r2.dir, 'paper', 'main.tex')}`

    await review(r, await newSession(r), text(r))
    await adoptPaperSkill(r)
    await r.review.update({ writingSkill: null })
    await review(r, await newSession(r), text(r))

    expect(prompts).toHaveLength(2)
    for (const prompt of prompts) expect(prompt).not.toContain(WRITING)
  })

  it('links the adopted skill into both agent homes', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)

    expect(await readlink(join(r.claudeSkills, 'paper-writing'))).toBe(join(r.library, 'paper-writing'))
    expect(await readlink(join(r.agentsSkills, 'paper-writing'))).toBe(join(r.library, 'paper-writing'))
    expect(await readFile(join(r.agentsSkills, 'paper-writing', 'SKILL.md'), 'utf8')).toBe(await readFile(join(folder, 'SKILL.md'), 'utf8'))
    expect((await r.review.skills())[0]).toMatchObject({ name: 'paper-writing', adoptedFrom: await realpath(folder), blockedIn: [] })
  })

  it('counts a write into the real folder of an adopted skill as a skill write', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)
    await r.review.update({ threshold: 5 })
    const id = await newSession(r)

    await say(r, id, 'tools 2')
    expect(r.review.toolCalls(id)).toBe(2)
    await say(r, id, `writeskill ${join(await realpath(folder), 'author_profile', 'extra.md')}`)

    expect(r.review.toolCalls(id)).toBe(0)
  })

  it('stops linking a released skill and leaves the folder', async () => {
    const r = await rig()
    const folder = await adoptPaperSkill(r)

    await r.review.release('paper-writing')

    await expect(lstat(join(r.claudeSkills, 'paper-writing'))).rejects.toThrow('ENOENT')
    await expect(lstat(join(r.agentsSkills, 'paper-writing'))).rejects.toThrow('ENOENT')
    expect(await voice(folder)).toBe(VOICE)
  })
})
