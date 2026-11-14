import { chmod, lstat, mkdir, readlink, realpath, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { occupiedFolders, publish, skillNames } from '../src/publish.ts'
import { removeDir, tempDir, writeText } from './helpers.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await chmod(join(dir, 'locked'), 0o755).catch(() => undefined)
    await removeDir(dir)
  }
})

async function setup() {
  const dir = await tempDir()
  dirs.push(dir)
  const library = join(dir, 'library')
  return { dir, library, claude: join(dir, 'claude', 'skills'), agents: join(dir, 'agents', 'skills') }
}

const skill = (library: string, name: string) => writeText(join(library, name, 'SKILL.md'), `---\nname: ${name}\n---\nbody\n`)

describe('publish', () => {
  it('links every library skill into each folder and creates the folders', async () => {
    const { library, claude, agents } = await setup()
    await skill(library, 'alpha')
    await skill(library, 'beta')

    const result = await publish(library, [claude, agents])

    expect(result).toEqual({ occupied: [], unreadable: [], unwritable: [] })
    for (const folder of [claude, agents]) {
      expect(await readlink(join(folder, 'alpha'))).toBe(join(library, 'alpha'))
      expect(await readlink(join(folder, 'beta'))).toBe(join(library, 'beta'))
    }
  })

  it('ignores a library folder with no SKILL.md and a hidden folder', async () => {
    const { library, claude } = await setup()
    await skill(library, 'alpha')
    await writeText(join(library, 'notes', 'readme.md'), 'x')
    await skill(library, '.trash')

    await publish(library, [claude])

    expect(await skillNames(library)).toEqual(['alpha'])
    await expect(lstat(join(claude, 'notes'))).rejects.toThrow('ENOENT')
    await expect(lstat(join(claude, '.trash'))).rejects.toThrow('ENOENT')
  })

  it('changes nothing on a second run', async () => {
    const { library, claude } = await setup()
    await skill(library, 'alpha')
    await publish(library, [claude])
    const before = (await lstat(join(claude, 'alpha'))).ino

    const second = await publish(library, [claude])

    expect(second).toEqual({ occupied: [], unreadable: [], unwritable: [] })
    expect((await lstat(join(claude, 'alpha'))).ino).toBe(before)
  })

  it('leaves a real folder or a link elsewhere under the same name alone and reports both', async () => {
    const { dir, library, claude, agents } = await setup()
    await skill(library, 'alpha')
    await skill(library, 'beta')
    await writeText(join(claude, 'alpha', 'SKILL.md'), 'mine')
    await mkdir(agents, { recursive: true })
    await writeText(join(dir, 'elsewhere', 'SKILL.md'), 'theirs')
    await symlink(join(dir, 'elsewhere'), join(agents, 'beta'), 'dir')

    const result = await publish(library, [claude, agents])

    expect(result.occupied).toEqual([
      { folder: claude, skill: 'alpha' },
      { folder: agents, skill: 'beta' },
    ])
    expect((await lstat(join(claude, 'alpha'))).isSymbolicLink()).toBe(false)
    expect(await readlink(join(agents, 'beta'))).toBe(join(dir, 'elsewhere'))
    expect(await readlink(join(claude, 'beta'))).toBe(join(library, 'beta'))
    expect(await occupiedFolders(library, [claude, agents])).toEqual({ occupied: result.occupied, unreadable: [] })
  })

  it('removes the link of a skill that left the library and keeps links and folders it does not own', async () => {
    const { dir, library, claude } = await setup()
    await skill(library, 'alpha')
    await skill(library, 'beta')
    await publish(library, [claude])
    await writeText(join(dir, 'elsewhere', 'SKILL.md'), 'theirs')
    await symlink(join(dir, 'elsewhere'), join(claude, 'foreign'), 'dir')
    await writeText(join(claude, 'mine', 'SKILL.md'), 'mine')
    await rm(join(library, 'beta'), { recursive: true })

    await publish(library, [claude])

    await expect(lstat(join(claude, 'beta'))).rejects.toThrow('ENOENT')
    expect(await readlink(join(claude, 'alpha'))).toBe(join(library, 'alpha'))
    expect(await readlink(join(claude, 'foreign'))).toBe(join(dir, 'elsewhere'))
    expect((await lstat(join(claude, 'mine'))).isDirectory()).toBe(true)
  })

  it('does nothing for a folder that is the library itself', async () => {
    const { library } = await setup()
    await skill(library, 'alpha')

    expect(await publish(library, [library])).toEqual({ occupied: [], unreadable: [], unwritable: [] })
    expect(await skillNames(library)).toEqual(['alpha'])
  })

  it('reports a folder it cannot write to and still serves the others', async () => {
    const { dir, library, agents } = await setup()
    await skill(library, 'alpha')
    await mkdir(join(dir, 'locked'))
    await chmod(join(dir, 'locked'), 0o500)
    const locked = join(dir, 'locked', 'skills')

    const result = await publish(library, [locked, agents])

    expect(result.unwritable).toHaveLength(1)
    expect(result.unwritable[0]?.folder).toBe(locked)
    expect(await readlink(join(agents, 'alpha'))).toBe(join(library, 'alpha'))
  })

  it('picks the skill up again when the same skill returns to the library', async () => {
    const { library, claude } = await setup()
    await skill(library, 'alpha')
    await publish(library, [claude])
    await rm(join(library, 'alpha'), { recursive: true })
    await skill(library, 'alpha')

    expect(await publish(library, [claude])).toEqual({ occupied: [], unreadable: [], unwritable: [] })
    expect(await readlink(join(claude, 'alpha'))).toBe(join(library, 'alpha'))
  })
})

describe('occupiedFolders', () => {
  it('treats a folder that does not exist yet as empty', async () => {
    const { library, claude } = await setup()
    await skill(library, 'alpha')

    expect(await occupiedFolders(library, [claude])).toEqual({ occupied: [], unreadable: [] })
  })

  it('reports a folder it cannot read instead of showing it as free, and still checks the others', async () => {
    const { dir, library, agents } = await setup()
    await skill(library, 'alpha')
    await writeText(join(agents, 'alpha', 'SKILL.md'), 'mine')
    await mkdir(join(dir, 'locked', 'skills'), { recursive: true })
    await chmod(join(dir, 'locked'), 0o000)
    const sealed = join(dir, 'locked', 'skills')

    const result = await occupiedFolders(library, [sealed, agents])

    expect(result.occupied).toEqual([{ folder: agents, skill: 'alpha' }])
    expect(result.unreadable).toHaveLength(1)
    expect(result.unreadable[0]?.folder).toBe(sealed)
    expect(String(result.unreadable[0]?.error)).toContain('EACCES')
  })

  it('reports a library skill whose SKILL.md it cannot stat instead of dropping the skill', async () => {
    const { library, claude } = await setup()
    await skill(library, 'alpha')
    await skill(library, 'beta')
    await chmod(join(library, 'beta'), 0o000)
    try {
      const publication = await publish(library, [claude])

      expect(publication.unreadable.map((f) => f.folder)).toEqual([library])
      expect(String(publication.unreadable[0]?.error)).toContain('EACCES')
      expect(publication.occupied).toEqual([])
      await expect(lstat(join(claude, 'alpha'))).rejects.toThrow('ENOENT')
    } finally {
      await chmod(join(library, 'beta'), 0o755)
    }
  })

  it('reports an unreadable library from both functions instead of throwing', async () => {
    const { dir, claude } = await setup()
    const library = join(dir, 'library-file')
    await writeText(library, 'not a folder')

    const occupancy = await occupiedFolders(library, [claude])
    const publication = await publish(library, [claude])

    expect(occupancy.unreadable.map((f) => f.folder)).toEqual([library])
    expect(publication).toMatchObject({ occupied: [], unwritable: [] })
    expect(publication.unreadable.map((f) => f.folder)).toEqual([library])
  })
})

describe('publish with a skill adopted from another folder', () => {
  async function adopted() {
    const setupResult = await setup()
    const folder = join(setupResult.dir, 'zcode', 'paper-writing')
    await writeText(join(folder, 'SKILL.md'), '---\nname: paper-writing\n---\nbody\n')
    await mkdir(setupResult.library, { recursive: true })
    await symlink(folder, join(setupResult.library, 'paper-writing'))
    return { ...setupResult, folder }
  }

  it('links it into every folder, so each agent reads the real folder', async () => {
    const { library, claude, agents, folder } = await adopted()

    const result = await publish(library, [claude, agents])

    expect(result).toEqual({ occupied: [], unreadable: [], unwritable: [] })
    for (const target of [claude, agents]) expect(await realpath(join(target, 'paper-writing'))).toBe(await realpath(folder))
  })

  it('counts a link that already resolves to the same folder as linked, and leaves it as it is', async () => {
    const { library, claude, agents, folder } = await adopted()
    await mkdir(claude, { recursive: true })
    await symlink(folder, join(claude, 'paper-writing'))

    const result = await publish(library, [claude, agents])

    expect(result.occupied).toEqual([])
    expect(await readlink(join(claude, 'paper-writing'))).toBe(folder)
    expect((await occupiedFolders(library, [claude, agents])).occupied).toEqual([])
  })

  it('counts the real folder itself as linked when it sits in an agent folder', async () => {
    const { dir, library, claude } = await setup()
    const folder = join(claude, 'paper-writing')
    await writeText(join(folder, 'SKILL.md'), '---\nname: paper-writing\n---\nbody\n')
    await mkdir(library, { recursive: true })
    await symlink(folder, join(library, 'paper-writing'))

    const result = await publish(library, [claude, join(dir, 'agents', 'skills')])

    expect(result.occupied).toEqual([])
    expect((await lstat(folder)).isDirectory()).toBe(true)
    expect((await lstat(folder)).isSymbolicLink()).toBe(false)
  })

  it('never replaces a different skill of the same name', async () => {
    const { dir, library, claude, agents } = await adopted()
    await writeText(join(claude, 'paper-writing', 'SKILL.md'), '---\nname: paper-writing\n---\nthe user own\n')
    await mkdir(join(dir, 'else'), { recursive: true })
    await mkdir(agents, { recursive: true })
    await symlink(join(dir, 'else'), join(agents, 'paper-writing'))

    const result = await publish(library, [claude, agents])

    expect(result.occupied).toEqual([{ folder: claude, skill: 'paper-writing' }, { folder: agents, skill: 'paper-writing' }])
    expect((await lstat(join(claude, 'paper-writing'))).isSymbolicLink()).toBe(false)
    expect(await readlink(join(agents, 'paper-writing'))).toBe(join(dir, 'else'))
  })

  it('removes the link it made after the skill is released, and keeps the user own link to the folder', async () => {
    const { library, claude, agents, folder } = await adopted()
    await mkdir(claude, { recursive: true })
    await symlink(folder, join(claude, 'paper-writing'))
    await publish(library, [claude, agents])
    expect(await readlink(join(agents, 'paper-writing'))).toBe(join(library, 'paper-writing'))

    await rm(join(library, 'paper-writing'))
    await publish(library, [claude, agents])

    await expect(lstat(join(agents, 'paper-writing'))).rejects.toThrow('ENOENT')
    expect(await readlink(join(claude, 'paper-writing'))).toBe(folder)
  })
})
