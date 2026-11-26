import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfineError } from '../src/confine.ts'
import { listMarkdown, openableMedia, readMarkdown, stampOf } from '../src/markdown.ts'
import { remove, scratch, writeFiles } from './helpers.ts'

let dir = ''
let cwd = ''

beforeEach(async () => {
  dir = await scratch()
  cwd = join(dir, 'project')
  await mkdir(cwd)
})
afterEach(async () => {
  await remove(dir)
})

describe('listing Markdown files', () => {
  it('lists .md and .markdown files in any case, newest first, and no other file', async () => {
    await writeFiles(cwd, { 'README.md': '# a', 'docs/guide.markdown': '# b', 'docs/UP.MD': '# c', 'notes.txt': 'x', 'paper.pdf': '%PDF' })
    await utimes(join(cwd, 'docs/guide.markdown'), new Date(3000), new Date(3000))
    await utimes(join(cwd, 'README.md'), new Date(2000), new Date(2000))
    await utimes(join(cwd, 'docs/UP.MD'), new Date(1000), new Date(1000))

    const listing = await listMarkdown(cwd)

    expect(listing.files.map((file) => file.path)).toEqual(['docs/guide.markdown', 'README.md', 'docs/UP.MD'])
    expect(listing.truncated).toBe(false)
  })

  it('skips node_modules and .git, and what a .gitignore of the folder or of a subfolder ignores', async () => {
    await writeFiles(cwd, {
      '.gitignore': 'secret.md\nbuild/\n',
      'node_modules/pkg/README.md': 'x',
      '.git/notes.md': 'x',
      'secret.md': 'x',
      'build/out.md': 'x',
      'kept.md': 'x',
      'sub/.gitignore': '*.draft.md\n!keep.draft.md\n',
      'sub/a.draft.md': 'x',
      'sub/keep.draft.md': 'x',
      'sub/plain.md': 'x',
      'other/a.draft.md': 'x',
    })

    const names = (await listMarkdown(cwd)).files.map((file) => file.path).sort()

    expect(names).toEqual(['kept.md', 'other/a.draft.md', 'sub/keep.draft.md', 'sub/plain.md'])
  })

  it('still reads an ignored file that is asked for by name', async () => {
    await writeFiles(cwd, { '.gitignore': 'secret.md\n', 'secret.md': '# hidden from the list' })

    expect((await readMarkdown(cwd, 'secret.md', undefined)).text).toBe('# hidden from the list')
  })

  it('stops at 300 files, newest first, and says the list is cut', async () => {
    const files: Record<string, string> = {}
    for (let index = 0; index < 305; index++) files[`n${String(index).padStart(3, '0')}.md`] = 'x'
    await writeFiles(cwd, files)
    for (let index = 0; index < 305; index++) await utimes(join(cwd, `n${String(index).padStart(3, '0')}.md`), new Date(1000 + index), new Date(1000 + index))

    const listing = await listMarkdown(cwd)

    expect(listing.files).toHaveLength(300)
    expect(listing.truncated).toBe(true)
    expect(listing.files[0]?.path).toBe('n304.md')
    expect(listing.files.some((file) => file.path === 'n000.md')).toBe(false)
  })

  it('returns an empty list for a folder that is gone', async () => {
    expect(await listMarkdown(join(dir, 'missing'))).toEqual({ files: [], truncated: false })
  })
})

describe('reading a Markdown file', () => {
  it('returns the text, the size and the modification time', async () => {
    await writeFiles(cwd, { 'docs/a.md': '# Title\n\nbody\n' })

    const document = await readMarkdown(cwd, 'docs/a.md', undefined)

    expect(document).toMatchObject({ path: 'docs/a.md', size: 14, text: '# Title\n\nbody\n' })
    expect(document.mtimeMs).toBeGreaterThan(0)
  })

  it('drops a byte order mark', async () => {
    await writeFile(join(cwd, 'bom.md'), '﻿# Title')

    expect((await readMarkdown(cwd, 'bom.md', undefined)).text).toBe('# Title')
  })

  it('sends no text when the caller already has this size and time, and the text again once the file changes', async () => {
    await writeFiles(cwd, { 'a.md': 'one' })
    const first = await readMarkdown(cwd, 'a.md', undefined)

    const same = await readMarkdown(cwd, 'a.md', stampOf(first.size, first.mtimeMs))
    await writeFile(join(cwd, 'a.md'), 'two!')
    const changed = await readMarkdown(cwd, 'a.md', stampOf(first.size, first.mtimeMs))

    expect(same.text).toBeNull()
    expect(changed.text).toBe('two!')
  })

  it('refuses a path outside the folder, a symlink out of it and a path with a null byte', async () => {
    await writeFiles(dir, { 'secret/outside.md': 'SECRET' })
    await symlink(join(dir, 'secret', 'outside.md'), join(cwd, 'leak.md'))
    await symlink(join(dir, 'secret'), join(cwd, 'linked'))

    for (const attempt of ['../secret/outside.md', join(dir, 'secret', 'outside.md'), 'leak.md', 'linked/outside.md', 'sub/../../secret/outside.md']) {
      await expect(readMarkdown(cwd, attempt, undefined), attempt).rejects.toMatchObject({ code: 'forbidden' })
    }
    await expect(readMarkdown(cwd, 'a\0.md', undefined)).rejects.toMatchObject({ code: 'bad-request' })
  })

  it('refuses a file that is not Markdown, a folder, a binary file and a file over 2 MB, and reports a missing one', async () => {
    await writeFiles(cwd, { 'notes.txt': 'x' })
    await mkdir(join(cwd, 'folder.md'))
    await writeFile(join(cwd, 'binary.md'), Buffer.from([0x23, 0x20, 0x00, 0x01]))
    await writeFile(join(cwd, 'huge.md'), 'a'.repeat(2 * 1024 * 1024 + 1))

    await expect(readMarkdown(cwd, 'notes.txt', undefined)).rejects.toMatchObject({ code: 'bad-request' })
    await expect(readMarkdown(cwd, 'folder.md', undefined)).rejects.toMatchObject({ code: 'bad-request' })
    await expect(readMarkdown(cwd, 'binary.md', undefined)).rejects.toMatchObject({ code: 'bad-request' })
    expect(await readMarkdown(cwd, 'huge.md', undefined).then(() => 'was read', (error: unknown) => (error instanceof ConfineError ? error.code : 'other'))).toBe('bad-request')
    await expect(readMarkdown(cwd, 'missing.md', undefined)).rejects.toMatchObject({ code: 'not-found' })
  })
})

describe('opening an image of the folder', () => {
  it('gives the type of each image extension', async () => {
    await writeFiles(cwd, { 'a.png': 'x', 'b.JPG': 'x', 'c.svg': 'x', 'd.webp': 'x', 'sub/e.gif': 'x' })

    const types = await Promise.all(['a.png', 'b.JPG', 'c.svg', 'd.webp', 'sub/e.gif'].map(async (name) => (await openableMedia(cwd, name)).contentType))

    expect(types).toEqual(['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif'])
  })

  it('refuses a file that is not an image, a path outside the folder and a symlink out of it', async () => {
    await writeFiles(dir, { 'secret/outside.png': 'SECRET' })
    await writeFiles(cwd, { 'script.js': 'x', 'a.md': 'x' })
    await symlink(join(dir, 'secret', 'outside.png'), join(cwd, 'leak.png'))

    await expect(openableMedia(cwd, 'script.js')).rejects.toMatchObject({ code: 'bad-request' })
    await expect(openableMedia(cwd, 'a.md')).rejects.toMatchObject({ code: 'bad-request' })
    await expect(openableMedia(cwd, '../secret/outside.png')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(openableMedia(cwd, 'leak.png')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(openableMedia(cwd, 'missing.png')).rejects.toMatchObject({ code: 'not-found' })
  })
})
