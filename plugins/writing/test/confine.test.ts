import { mkdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfineError, confine } from '../src/confine.ts'
import { remove, scratch, writeFiles } from './helpers.ts'

let base = ''
let cwd = ''
let outside = ''

beforeEach(async () => {
  base = await scratch()
  cwd = join(base, 'project')
  outside = join(base, 'secret')
  await writeFiles(cwd, { 'main.pdf': 'inside', 'sub/deep.pdf': 'deep' })
  await writeFiles(outside, { 'passwords.pdf': 'secret' })
  await symlink(join(outside, 'passwords.pdf'), join(cwd, 'leak.pdf'))
  await symlink(outside, join(cwd, 'linkdir'))
  await symlink(join(cwd, 'sub'), join(cwd, 'samedir'))
})
afterEach(async () => {
  await remove(base)
})

const refusal = async (path: string): Promise<string> => {
  const error = await confine(cwd, path).then(() => null, (failure: unknown) => failure)
  if (!(error instanceof ConfineError)) throw new Error(`expected a ConfineError for ${path}`)
  return error.code
}

describe('confine', () => {
  it('accepts a relative path and an absolute path that are inside the folder', async () => {
    expect((await confine(cwd, 'sub/deep.pdf')).relative).toBe('sub/deep.pdf')
    expect((await confine(cwd, join(cwd, 'main.pdf'))).relative).toBe('main.pdf')
    expect((await confine(cwd, 'sub/../main.pdf')).relative).toBe('main.pdf')
  })

  it('refuses .. that leaves the folder, however it is spelled', async () => {
    expect(await refusal('../secret/passwords.pdf')).toBe('forbidden')
    expect(await refusal('sub/../../secret/passwords.pdf')).toBe('forbidden')
    expect(await refusal('....//....//etc/passwd')).toBe('not-found')
  })

  it('refuses an absolute path outside the folder, existing or not', async () => {
    expect(await refusal(join(outside, 'passwords.pdf'))).toBe('forbidden')
    expect(await refusal('/etc/passwd')).toBe('forbidden')
    expect(await refusal('/definitely/not/here.pdf')).toBe('forbidden')
  })

  it('refuses a symlink to a file outside the folder', async () => {
    expect(await refusal('leak.pdf')).toBe('forbidden')
  })

  it('refuses a path through a symlinked folder that leads outside, and gives the same answer for a file that does not exist there', async () => {
    expect(await refusal('linkdir/passwords.pdf')).toBe('forbidden')
    expect(await refusal('linkdir/no-such.pdf')).toBe('forbidden')
  })

  it('follows a symlink whose target is still inside the folder', async () => {
    expect((await confine(cwd, 'samedir/deep.pdf')).relative).toBe('sub/deep.pdf')
  })

  it('refuses a sibling folder whose name starts with the folder name', async () => {
    await mkdir(`${cwd}-evil`)
    await writeFiles(`${cwd}-evil`, { 'x.pdf': 'x' })

    expect(await refusal(`${cwd}-evil/x.pdf`)).toBe('forbidden')
  })

  it('says not-found for a missing file inside the folder and bad-request for an empty or NUL path', async () => {
    expect(await refusal('missing.pdf')).toBe('not-found')
    expect(await refusal('')).toBe('bad-request')
    expect(await refusal('main.pdf\0.png')).toBe('bad-request')
  })
})
