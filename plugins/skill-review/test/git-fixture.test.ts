import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { fixtureEnv, git, makeUpstream } from './git-fixture.ts'

const exec = promisify(execFile)
let dir = ''
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('the git fixture', () => {
  it('drops GIT_DIR and the other GIT_ variables it inherits, and keeps its own author', () => {
    const env = fixtureEnv({ PATH: '/bin', GIT_DIR: '/somewhere/.git', GIT_WORK_TREE: '/somewhere', GIT_INDEX_FILE: '/somewhere/.git/index', GIT_AUTHOR_NAME: 'Someone' })

    expect(env['GIT_DIR']).toBeUndefined()
    expect(env['GIT_WORK_TREE']).toBeUndefined()
    expect(env['GIT_INDEX_FILE']).toBeUndefined()
    expect(env['PATH']).toBe('/bin')
    expect(env['GIT_AUTHOR_NAME']).toBe('Upstream')
  })

  it('leaves the repository named by an inherited GIT_DIR and its remote alone', async () => {
    dir = await mkdtemp(join(tmpdir(), 'mishu-git-fixture-'))
    const remote = join(dir, 'real-remote.git')
    const other = join(dir, 'other')
    await git(dir, 'init', '--bare', '--initial-branch=main', remote)
    await git(dir, 'clone', '--quiet', remote, other)
    await git(other, 'commit', '--quiet', '--allow-empty', '-m', 'mine')
    await git(other, 'push', '--quiet', 'origin', 'HEAD:main')
    const before = await git(other, 'rev-parse', 'HEAD')
    const saved = { GIT_DIR: process.env['GIT_DIR'], GIT_WORK_TREE: process.env['GIT_WORK_TREE'] }
    process.env['GIT_DIR'] = join(other, '.git')
    process.env['GIT_WORK_TREE'] = other
    try {
      await makeUpstream(join(dir, 'fixture'), { 'a.txt': 'a' })
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, name)
        else process.env[name] = value
      }
    }

    const { stdout: remoteHead } = await exec('git', ['rev-parse', 'refs/heads/main'], { cwd: remote, env: fixtureEnv() })
    expect(await git(other, 'rev-parse', 'HEAD')).toBe(before)
    expect(remoteHead.trim()).toBe(before)
  })
})
