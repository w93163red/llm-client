import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveMention, resolveMentions } from '../src/mentions.ts'
import { removeDir, tempDir } from './helpers.ts'

let base = ''
let folder = ''
beforeEach(async () => {
  base = await tempDir('mishu-mentions-')
  folder = join(base, 'project')
  mkdirSync(join(folder, 'src'), { recursive: true })
  writeFileSync(join(folder, 'src', 'a.ts'), 'export {}\n')
  writeFileSync(join(folder, 'notes.md'), '# notes\n')
  writeFileSync(join(base, 'secret.txt'), 'outside\n')
})
afterEach(async () => {
  await removeDir(base)
})

const refusal = (mention: string, cwd = folder) => {
  try {
    resolveMention(cwd, mention)
  } catch (error) {
    return error
  }
  return undefined
}

describe('resolveMention', () => {
  it('returns the relative posix path and the real path of a file inside the folder', () => {
    expect(resolveMention(folder, 'src/a.ts')).toEqual({ relative: 'src/a.ts', path: join(realpathSync(folder), 'src', 'a.ts') })
  })

  it('normalizes a leading ./ and doubled slashes', () => {
    expect(resolveMention(folder, './src//a.ts').relative).toBe('src/a.ts')
  })

  it('refuses an absolute path with a message that says what to do', () => {
    expect(refusal(join(folder, 'notes.md'))).toMatchObject({ code: 'bad-request', message: expect.stringContaining('is an absolute path') as unknown })
  })

  it('refuses a .. segment, even when the result would land back inside the folder', () => {
    expect(refusal('../secret.txt')).toMatchObject({ code: 'bad-request', message: '../secret.txt leaves the session folder' })
    expect(refusal('src/../notes.md')).toMatchObject({ code: 'bad-request', message: 'src/../notes.md leaves the session folder' })
  })

  it('refuses a NUL character', () => {
    expect(refusal('notes.md\0.png')).toMatchObject({ code: 'bad-request', message: 'a file mention cannot contain a NUL character' })
  })

  it('refuses a symlink whose target is outside the folder', () => {
    symlinkSync(join(base, 'secret.txt'), join(folder, 'link.txt'))
    expect(refusal('link.txt')).toMatchObject({ code: 'bad-request', message: 'link.txt resolves outside the session folder' })
  })

  it('refuses a path through a directory symlink that leaves the folder', () => {
    symlinkSync(base, join(folder, 'up'))
    expect(refusal('up/secret.txt')).toMatchObject({ code: 'bad-request', message: 'up/secret.txt resolves outside the session folder' })
  })

  it('refuses a symlink into a sibling folder whose name starts with the name of the session folder', () => {
    mkdirSync(join(base, 'project-evil'))
    writeFileSync(join(base, 'project-evil', 'loot.txt'), 'outside\n')
    symlinkSync(join(base, 'project-evil', 'loot.txt'), join(folder, 'sibling.txt'))
    expect(refusal('sibling.txt')).toMatchObject({ code: 'bad-request', message: 'sibling.txt resolves outside the session folder' })
  })

  it('follows a symlink that stays inside the folder', () => {
    symlinkSync(join(folder, 'notes.md'), join(folder, 'alias.md'))
    expect(resolveMention(folder, 'alias.md').path).toBe(join(realpathSync(folder), 'notes.md'))
  })

  it('refuses a directory and a missing file', () => {
    expect(refusal('src')).toMatchObject({ code: 'bad-request', message: 'src is not a regular file' })
    expect(refusal('nope.ts')).toMatchObject({ code: 'bad-request', message: 'nope.ts does not exist in the session folder' })
  })

  it('refuses a mention that normalizes to nothing', () => {
    expect(refusal('./')).toMatchObject({ code: 'bad-request', message: 'a file mention needs a file name' })
  })

  it('refuses when the session folder is gone', () => {
    expect(refusal('notes.md', join(base, 'gone'))).toMatchObject({ code: 'bad-request' })
  })
})

describe('resolveMentions', () => {
  it('keeps the first appearance of a file named twice, in order', () => {
    expect(resolveMentions(folder, ['notes.md', './src/a.ts', 'notes.md']).map(({ relative }) => relative)).toEqual(['notes.md', 'src/a.ts'])
  })
})
