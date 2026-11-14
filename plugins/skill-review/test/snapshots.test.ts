import { lstat, mkdir, readdir, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SkillSnapshots } from '../src/snapshots.ts'
import { makePaperSkill, removeDir, tempDir, writeText } from './helpers.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

async function setup(start = Date.parse('2026-11-13T10:00:00.000Z')) {
  const dir = await tempDir()
  dirs.push(dir)
  const folder = await makePaperSkill(join(dir, 'zcode', 'paper-writing'))
  let now = start
  const snapshots = new SkillSnapshots(join(dir, 'skill-snapshots'), () => now)
  return { dir, folder, snapshots, tick: (ms: number) => { now += ms } }
}

const tree = async (root: string): Promise<Record<string, string>> => {
  const found: Record<string, string> = {}
  async function walk(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
      const path = join(dir, name)
      if ((await lstat(path)).isDirectory()) await walk(path)
      else found[path.slice(root.length + 1)] = await readFile(path, 'utf8')
    }
  }
  await walk(root)
  return found
}

describe('SkillSnapshots.take', () => {
  it('copies the whole folder under skill-snapshots/<skill>/<timestamp> with its session', async () => {
    const { dir, folder, snapshots } = await setup()

    const taken = await snapshots.take('paper-writing', folder, { session: 's-1', reason: 'review' })

    expect(taken).toEqual({ skill: 'paper-writing', id: '20261113T100000000Z', at: '2026-11-13T10:00:00.000Z', session: 's-1', reason: 'review', files: 3 })
    expect(await tree(join(dir, 'skill-snapshots', 'paper-writing', '20261113T100000000Z', 'skill'))).toEqual(await tree(folder))
  })

  it('keeps links inside the folder as links', async () => {
    const { dir, folder, snapshots } = await setup()
    await symlink('SKILL.md', join(folder, 'alias.md'))

    const taken = await snapshots.take('paper-writing', folder, { session: null, reason: 'review' })

    expect((await lstat(join(dir, 'skill-snapshots', 'paper-writing', taken.id, 'skill', 'alias.md'))).isSymbolicLink()).toBe(true)
  })

  it('gives two snapshots taken in the same millisecond different ids', async () => {
    const { folder, snapshots } = await setup()
    const first = await snapshots.take('paper-writing', folder, { session: 'a', reason: 'review' })
    const second = await snapshots.take('paper-writing', folder, { session: 'b', reason: 'review' })

    expect([first.id, second.id]).toEqual(['20261113T100000000Z', '20261113T100000000Z-2'])
  })

  it('keeps the newest 20 snapshots of a skill', async () => {
    const { folder, snapshots, tick } = await setup()
    for (let n = 0; n < 22; n++) {
      await snapshots.take('paper-writing', folder, { session: `s-${String(n)}`, reason: 'review' })
      tick(1000)
    }

    const listed = await snapshots.list()

    expect(listed).toHaveLength(20)
    expect(listed[0]?.session).toBe('s-21')
    expect(listed.at(-1)?.session).toBe('s-2')
  })
})

describe('SkillSnapshots.list', () => {
  it('lists newest first, across skills, and skips a folder with no complete record', async () => {
    const { dir, folder, snapshots, tick } = await setup()
    await snapshots.take('paper-writing', folder, { session: 'a', reason: 'review' })
    tick(5000)
    await snapshots.take('notes', folder, { session: 'b', reason: 'review' })
    await mkdir(join(dir, 'skill-snapshots', 'paper-writing', '20261113T120000000Z', 'skill'), { recursive: true })

    expect((await snapshots.list()).map((s) => [s.skill, s.session])).toEqual([['notes', 'b'], ['paper-writing', 'a']])
  })

  it('is empty before the first snapshot', async () => {
    const { snapshots } = await setup()
    expect(await snapshots.list()).toEqual([])
  })

  it('knows whether a session already has a review snapshot of a skill', async () => {
    const { folder, snapshots } = await setup()
    await snapshots.take('paper-writing', folder, { session: 's-1', reason: 'review' })
    await snapshots.take('paper-writing', folder, { session: 's-2', reason: 'before-restore' })

    expect(await snapshots.hasReviewSnapshot('paper-writing', 's-1')).toBe(true)
    expect(await snapshots.hasReviewSnapshot('paper-writing', 's-2')).toBe(false)
    expect(await snapshots.hasReviewSnapshot('notes', 's-1')).toBe(false)
  })
})

describe('SkillSnapshots.restore', () => {
  it('puts back an edited file, a deleted file and removes a file that was added', async () => {
    const { folder, snapshots, tick } = await setup()
    const taken = await snapshots.take('paper-writing', folder, { session: 's-1', reason: 'review' })
    const original = await tree(folder)
    tick(1000)
    await writeText(join(folder, 'author_profile', 'voice.md'), 'Long sentences.\n')
    await rm(join(folder, 'writing_checklists', 'intro.md'))
    await writeText(join(folder, 'examples', 'new.md'), 'added by the review\n')

    const { restored } = await snapshots.restore('paper-writing', taken.id, folder)

    expect(restored).toEqual(taken)
    expect(await tree(folder)).toEqual(original)
    await expect(lstat(join(folder, 'examples'))).rejects.toThrow('ENOENT')
  })

  it('takes a copy of the folder first, so a restore can be undone', async () => {
    const { folder, snapshots, tick } = await setup()
    const taken = await snapshots.take('paper-writing', folder, { session: 's-1', reason: 'review' })
    tick(1000)
    await writeText(join(folder, 'author_profile', 'voice.md'), 'Long sentences.\n')

    const { backup } = await snapshots.restore('paper-writing', taken.id, folder)
    expect(backup).toMatchObject({ reason: 'before-restore', session: null, files: 3 })
    tick(1000)
    await snapshots.restore('paper-writing', backup.id, folder)

    expect(await readFile(join(folder, 'author_profile', 'voice.md'), 'utf8')).toBe('Long sentences.\n')
  })

  it.each([
    ['a skill name that climbs out', '../escape', '20261113T100000000Z'],
    ['an id that is not a timestamp', 'paper-writing', '../x'],
  ])('refuses %s', async (_label, skill, id) => {
    const { folder, snapshots } = await setup()
    await expect(snapshots.restore(skill, id, folder)).rejects.toMatchObject({ code: 'bad-request' })
  })

  it('refuses an id that has no snapshot and changes nothing', async () => {
    const { folder, snapshots } = await setup()
    const before = await tree(folder)
    await expect(snapshots.restore('paper-writing', '20261113T100000000Z', folder)).rejects.toMatchObject({ code: 'not-found' })
    expect(await tree(folder)).toEqual(before)
    expect(await snapshots.list()).toEqual([])
  })
})
