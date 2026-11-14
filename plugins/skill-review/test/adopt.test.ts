import { lstat, mkdir, readFile, readlink, realpath, symlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { adopt, adoptedFrom, expandHome, release } from '../src/adopt.ts'
import { snapshot } from '../src/library.ts'
import { makePaperSkill, removeDir, tempDir, writeText } from './helpers.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

async function setup() {
  const dir = await tempDir()
  dirs.push(dir)
  const library = join(dir, 'library')
  await mkdir(library)
  const folder = await makePaperSkill(join(dir, 'elsewhere', 'paper-writing'))
  return { dir, library, folder }
}

describe('adopt', () => {
  it('links the library entry to the real folder and leaves the folder where it is', async () => {
    const { library, folder } = await setup()
    const before = await lstat(folder)

    const adopted = await adopt(library, folder)

    expect(adopted).toEqual({ name: 'paper-writing', path: await realpath(folder) })
    expect(await readlink(join(library, 'paper-writing'))).toBe(await realpath(folder))
    expect((await lstat(join(library, 'paper-writing'))).isSymbolicLink()).toBe(true)
    expect((await lstat(folder)).ino).toBe(before.ino)
    expect(await readFile(join(library, 'paper-writing', 'author_profile', 'voice.md'), 'utf8')).toBe('Short sentences. No hedging.\n')
  })

  it('follows a link to the folder, so the entry points at the real path', async () => {
    const { dir, library, folder } = await setup()
    const alias = join(dir, 'alias')
    await symlink(folder, alias)

    const adopted = await adopt(library, alias, 'prose')

    expect(adopted).toEqual({ name: 'prose', path: await realpath(folder) })
    expect(await readlink(join(library, 'prose'))).toBe(await realpath(folder))
  })

  it('adopting the same folder twice changes nothing', async () => {
    const { library, folder } = await setup()
    await adopt(library, folder)
    const first = await lstat(join(library, 'paper-writing'))

    await expect(adopt(library, folder)).resolves.toMatchObject({ name: 'paper-writing' })

    expect((await lstat(join(library, 'paper-writing'))).ino).toBe(first.ino)
  })

  it('never replaces a different skill of the same name', async () => {
    const { library, folder } = await setup()
    await writeText(join(library, 'paper-writing', 'SKILL.md'), '---\nname: paper-writing\n---\nmine\n')

    await expect(adopt(library, folder)).rejects.toThrow('already taken')

    expect(await readFile(join(library, 'paper-writing', 'SKILL.md'), 'utf8')).toBe('---\nname: paper-writing\n---\nmine\n')
    expect((await lstat(join(library, 'paper-writing'))).isSymbolicLink()).toBe(false)
  })

  it('never replaces an entry that links to another folder', async () => {
    const { dir, library, folder } = await setup()
    const other = await makePaperSkill(join(dir, 'other', 'paper-writing'))
    await adopt(library, other)

    await expect(adopt(library, folder)).rejects.toMatchObject({ code: 'bad-request' })

    expect(await readlink(join(library, 'paper-writing'))).toBe(await realpath(other))
  })

  it.each([
    ['a relative path', 'relative/skill', 'bad-request'],
    ['a path that does not exist', '/no/such/folder', 'not-found'],
  ])('refuses %s', async (_label, path, code) => {
    const { library } = await setup()
    await expect(adopt(library, path)).rejects.toMatchObject({ code })
  })

  it('refuses a folder with no SKILL.md', async () => {
    const { dir, library } = await setup()
    await writeText(join(dir, 'notes', 'readme.md'), 'x')
    await expect(adopt(library, join(dir, 'notes'))).rejects.toThrow('no SKILL.md')
  })

  it('refuses a name that is not a skill name', async () => {
    const { dir, library } = await setup()
    const odd = await makePaperSkill(join(dir, 'Paper Writing'))
    await expect(adopt(library, odd)).rejects.toThrow('is not a skill name')
    await expect(adopt(library, odd, 'paper-prose')).resolves.toMatchObject({ name: 'paper-prose' })
  })

  it('refuses a folder inside the library and a folder that holds it', async () => {
    const { dir, library } = await setup()
    await makePaperSkill(join(library, 'own'))
    await expect(adopt(library, join(library, 'own'))).rejects.toThrow('contain each other')
    await makePaperSkill(dir)
    await expect(adopt(library, dir)).rejects.toThrow('contain each other')
  })

  it('expands ~ to the home folder', () => {
    expect(expandHome('~/.zcode/skills/x')).toBe(join(homedir(), '.zcode', 'skills', 'x'))
    expect(expandHome('/abs/x')).toBe('/abs/x')
  })
})

describe('adoptedFrom and release', () => {
  it('reports the real folder of an adopted skill and nothing for a skill that lives in the library', async () => {
    const { library, folder } = await setup()
    await adopt(library, folder)
    await makePaperSkill(join(library, 'own'))

    expect(await adoptedFrom(library, 'paper-writing')).toBe(await realpath(folder))
    expect(await adoptedFrom(library, 'own')).toBeNull()
    expect(await adoptedFrom(library, 'missing')).toBeNull()
  })

  it('release removes the link and keeps every file of the folder', async () => {
    const { library, folder } = await setup()
    await adopt(library, folder)

    await release(library, 'paper-writing')

    await expect(lstat(join(library, 'paper-writing'))).rejects.toThrow('ENOENT')
    expect(await readFile(join(folder, 'author_profile', 'voice.md'), 'utf8')).toBe('Short sentences. No hedging.\n')
  })

  it('release refuses a skill that lives in the library and one that does not exist', async () => {
    const { library } = await setup()
    await makePaperSkill(join(library, 'own'))
    await expect(release(library, 'own')).rejects.toMatchObject({ code: 'bad-request' })
    await expect(release(library, 'missing')).rejects.toMatchObject({ code: 'not-found' })
    expect((await lstat(join(library, 'own', 'SKILL.md'))).isFile()).toBe(true)
  })
})

describe('snapshot of a library with an adopted folder', () => {
  it('reads the files of the adopted folder and does not follow a link inside it', async () => {
    const { dir, library, folder } = await setup()
    await symlink(dir, join(folder, 'loop'))
    await adopt(library, folder)

    const files = await snapshot(library)

    expect([...files.keys()].sort()).toEqual(['paper-writing/SKILL.md', 'paper-writing/author_profile/voice.md', 'paper-writing/writing_checklists/intro.md'])
  })

  it('skips a dangling adopted link instead of failing', async () => {
    const { dir, library } = await setup()
    await symlink(join(dir, 'gone'), join(library, 'gone'))
    await makePaperSkill(join(library, 'own'))

    expect([...(await snapshot(library)).keys()].some((file) => file.startsWith('own/'))).toBe(true)
  })
})
