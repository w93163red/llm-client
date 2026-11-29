import { chmod, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FileListResponse, ProjectDirectory, SessionView } from '@mishu/protocol'
import { git } from '../../../plugins/skill-review/test/git-fixture.ts'
import { FILE_INDEX, FileIndex, rankFiles } from '../src/files.ts'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir } from './helpers.ts'

let dir = ''
let repo = ''
let plain = ''

async function put(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
}

beforeEach(async () => {
  dir = await tempDir()
  repo = join(dir, 'repo')
  plain = join(dir, 'plain')
  await mkdir(repo)
  await git(repo, 'init', '--quiet', '--initial-branch=main')
  await put(repo, { '.gitignore': 'secret.env\nbuild/\n', 'a.ts': '', 'src/b.ts': '', 'src/deep/c.ts': '' })
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '--quiet', '-m', 'init')
  await put(repo, { 'secret.env': 'x', 'build/out.js': '', 'untracked.md': '' })
  await put(plain, { 'one.txt': '', 'sub/two.txt': '', '.hidden/three.txt': '', 'node_modules/pkg/four.js': '', '.git/config': '' })
})
afterEach(async () => {
  await removeDir(dir)
})

const search = (cwd: string, query = '', limit = 50, index = new FileIndex()) => index.search(cwd, query, limit)

describe('listing a git folder', () => {
  it('leaves out ignored files and includes untracked files that are not ignored', async () => {
    const { files, truncated } = await search(repo)
    expect([...files].sort()).toEqual(['.gitignore', 'a.ts', 'src/b.ts', 'src/deep/c.ts', 'untracked.md'])
    expect(truncated).toBe(false)
  })

  it('lists a subfolder of the repository relative to that subfolder', async () => {
    expect((await search(join(repo, 'src'))).files.sort()).toEqual(['b.ts', 'deep/c.ts'])
  })

  it('drops a tracked file that was deleted from disk and a link that leaves the folder', async () => {
    await rm(join(repo, 'a.ts'))
    await symlink(join(dir, 'plain', 'one.txt'), join(repo, 'leak.txt'))
    const { files } = await search(repo)
    expect(files).not.toContain('a.ts')
    expect(files).not.toContain('leak.txt')
  })

  it('ignores GIT_DIR from the environment of the server and still leaves out what git ignores', async () => {
    const files = (await search(repo, '', 50, new FileIndex({ env: { ...process.env, GIT_DIR: join(plain, 'nowhere') } }))).files
    expect(files).toContain('src/b.ts')
    expect(files).not.toContain('secret.env')
    expect(files).not.toContain('build/out.js')
  })

  it('stops waiting for a git that does not answer in time and walks the folder instead', async () => {
    const bin = join(dir, 'bin')
    await put(bin, { 'git': '#!/bin/sh\nexec sleep 30\n' })
    await chmod(join(bin, 'git'), 0o755)
    const index = new FileIndex({ env: { PATH: `${bin}:/bin:/usr/bin` }, limits: { ...FILE_INDEX, gitTimeoutMs: 300 } })
    expect((await search(repo, '', 50, index)).files).toContain('secret.env')
  })

  it('caps the files taken from git and says it is truncated, but not when the list just fits', async () => {
    const capped = await search(repo, '', 50, new FileIndex({ limits: { ...FILE_INDEX, gitEntries: 3 } }))
    expect(capped.files).toHaveLength(3)
    expect(capped.truncated).toBe(true)
    const fits = await search(repo, '', 50, new FileIndex({ limits: { ...FILE_INDEX, gitEntries: 5 } }))
    expect(fits.files).toHaveLength(5)
    expect(fits.truncated).toBe(false)
  })
})

describe('listing a folder that is not a git repository', () => {
  it('walks it and skips .git, node_modules and dot-directories', async () => {
    expect((await search(plain)).files.sort()).toEqual(['one.txt', 'sub/two.txt'])
  })

  it('does the same when git is not installed', async () => {
    expect((await search(plain, '', 50, new FileIndex({ env: { PATH: '' } }))).files.sort()).toEqual(['one.txt', 'sub/two.txt'])
    expect((await search(repo, '', 50, new FileIndex({ env: { PATH: '' } }))).files).toContain('secret.env')
  })

  it('stops at the entry cap and says it is truncated', async () => {
    await put(plain, Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`many/f${String(n)}.txt`, ''])))
    const index = new FileIndex({ limits: { ...FILE_INDEX, walkEntries: 10 } })
    const result = await search(plain, '', 50, index)
    expect(result.files).toHaveLength(10)
    expect(result.truncated).toBe(true)
  })

  it('skips a folder it may not read and lists the rest', async () => {
    await put(plain, { 'locked/hidden.txt': '' })
    await chmod(join(plain, 'locked'), 0o000)
    try {
      expect((await search(plain)).files.sort()).toEqual(['one.txt', 'sub/two.txt'])
    } finally {
      await chmod(join(plain, 'locked'), 0o755)
    }
  })

  it('stops at the depth cap and says it is truncated', async () => {
    await put(plain, { 'l1/l2/l3/deep.txt': '', 'l1/l2/mid.txt': '', 'l1/shallow.txt': '' })
    const result = await search(plain, '', 50, new FileIndex({ limits: { ...FILE_INDEX, walkDepth: 1 } }))
    expect(result.files).toContain('l1/shallow.txt')
    expect(result.files).not.toContain('l1/l2/mid.txt')
    expect(result.files).not.toContain('l1/l2/l3/deep.txt')
    expect(result.truncated).toBe(true)
  })
})

describe('limit and cache', () => {
  it('returns at most the limit and says truncated when more matches remain', async () => {
    const two = await search(repo, '', 2)
    expect(two.files).toHaveLength(2)
    expect(two.truncated).toBe(true)
    expect((await search(repo, '', 5)).truncated).toBe(false)
  })

  it('serves the same list for a few seconds and then sees a new file', async () => {
    let clock = 1_000
    const index = new FileIndex({ now: () => clock })
    expect((await search(repo, 'fresh', 50, index)).files).toEqual([])
    await put(repo, { 'fresh.txt': '' })
    expect((await search(repo, 'fresh', 50, index)).files).toEqual([])
    clock += FILE_INDEX.ttlMs + 1
    expect((await search(repo, 'fresh', 50, index)).files).toEqual(['fresh.txt'])
  })

  it('looks again once exactly the few seconds have passed', async () => {
    let clock = 1_000
    const index = new FileIndex({ now: () => clock })
    await search(repo, 'fresh', 50, index)
    await put(repo, { 'fresh.txt': '' })
    clock += FILE_INDEX.ttlMs
    expect((await search(repo, 'fresh', 50, index)).files).toEqual(['fresh.txt'])
  })

  it('keeps a list for each folder', async () => {
    const index = new FileIndex({ now: () => 1_000 })
    expect((await search(repo, '', 50, index)).files).toContain('a.ts')
    expect((await search(plain, '', 50, index)).files.sort()).toEqual(['one.txt', 'sub/two.txt'])
  })

  it('forgets the folder it looked at longest ago once it holds more than it may, and keeps the others', async () => {
    const third = join(dir, 'third')
    await put(third, { 'only.txt': '' })
    const index = new FileIndex({ now: () => 1_000, limits: { ...FILE_INDEX, cachedFolders: 2 } })
    await search(repo, 'new', 50, index)
    await search(plain, 'new', 50, index)
    await search(third, 'new', 50, index)
    await put(repo, { 'new-in-repo.txt': '' })
    await put(plain, { 'new-in-plain.txt': '' })
    expect((await search(plain, 'new', 50, index)).files).toEqual([])
    expect((await search(third, 'new', 50, index)).files).toEqual([])
    expect((await search(repo, 'new', 50, index)).files).toEqual(['new-in-repo.txt'])
  })
})

describe('ranking', () => {
  it('puts a basename match before a directory match, and a prefix before a middle match', () => {
    expect(rankFiles(['button/index.ts', 'src/ui/my-button-list.ts', 'src/Button.tsx', 'readme.md'], 'button')).toEqual(['src/Button.tsx', 'src/ui/my-button-list.ts', 'button/index.ts'])
  })

  it('prefers a consecutive prefix, then word-start matches, then scattered ones', () => {
    expect(rankFiles(['xabxc.ts', 'a_x_b_c.ts', 'abc.ts'], 'abc')).toEqual(['abc.ts', 'a_x_b_c.ts', 'xabxc.ts'])
  })

  it('matches case-insensitively and leaves out a path that is not a subsequence', () => {
    expect(rankFiles(['src/Main.ts', 'src/other.ts'], 'MAIN')).toEqual(['src/Main.ts'])
  })

  it('breaks a tie with the shorter path', () => {
    expect(rankFiles(['a/b/x.ts', 'a/x.ts'], 'x')).toEqual(['a/x.ts', 'a/b/x.ts'])
  })

  it('puts a match inside the file name before a better looking match that is spread over the folders', () => {
    expect(rankFiles(['abc/xyz.ts', 'x/zzazbzc.ts'], 'abc')).toEqual(['x/zzazbzc.ts', 'abc/xyz.ts'])
  })

  it.each([
    ['an underscore', 'za_bx.ts'],
    ['a dash', 'za-bx.ts'],
    ['a dot', 'za.bx.ts'],
    ['a space', 'za bx.ts'],
  ])('counts a letter after %s as the start of a word', (_, spaced) => {
    expect(rankFiles(['xaxbx.ts', spaced], 'ab')).toEqual([spaced, 'xaxbx.ts'])
  })

  it('counts a letter after a slash as the start of a word', () => {
    expect(rankFiles(['xaxbx/q.ts', 'za/bx/q.ts'], 'ab')).toEqual(['za/bx/q.ts', 'xaxbx/q.ts'])
  })

  it('counts the first letter of the path as the start of a word', () => {
    expect(rankFiles(['zab/z.ts', 'ab/zzzz.ts'], 'ab')).toEqual(['ab/zzzz.ts', 'zab/z.ts'])
  })

  it('puts letters that follow one another before the same letters apart', () => {
    expect(rankFiles(['xaxbx.ts', 'yabxx.ts'], 'ab')).toEqual(['yabxx.ts', 'xaxbx.ts'])
  })

  it('counts a capital letter inside a word as the start of a word', () => {
    expect(rankFiles(['foobar.ts', 'fooBar.ts'], 'fb')).toEqual(['fooBar.ts', 'foobar.ts'])
  })

  it('counts a letter in the file name above the same letter in a folder name when the whole query is not in the name', () => {
    expect(rankFiles(['a/b/x.ts', 'a/b-longer.ts'], 'ab')).toEqual(['a/b-longer.ts', 'a/b/x.ts'])
  })

  it('puts a file named exactly like the query before one whose name only starts with it', () => {
    expect(rankFiles(['readme.md', 'a/b/c/readme'], 'readme')).toEqual(['a/b/c/readme', 'readme.md'])
  })

  it('breaks a tie of score and length by the path, whatever order the paths came in', () => {
    expect(rankFiles(['b.ts', 'a.ts'], 'ts')).toEqual(['a.ts', 'b.ts'])
  })

  it('ignores spaces in the query', () => {
    expect(rankFiles(['src/main.ts', 'src/other.ts'], 'ma in')).toEqual(['src/main.ts'])
  })

  it('lists shallow paths first for an empty query', () => {
    expect(rankFiles(['a/b/c.ts', 'z.ts', 'm/n.ts'], '')).toEqual(['z.ts', 'm/n.ts', 'a/b/c.ts'])
  })
})

describe('GET /api/files', () => {
  let server: MishuServer
  beforeEach(async () => {
    server = await startServer(join(dir, 'data'))
  })
  afterEach(async () => {
    await server.close()
  })
  const route = (cwd: string, extra = '') => `/api/files?cwd=${encodeURIComponent(cwd)}${extra}`

  it('answers a FileListResponse with relative paths, best match first', async () => {
    const { status, json } = await api(server, 'GET', route(repo, '&q=deep'))
    expect(status).toBe(200)
    expect(FileListResponse.parse(json)).toEqual({ files: ['src/deep/c.ts'], truncated: false })
  })

  it('never returns an absolute path or a .. segment', async () => {
    const files = FileListResponse.parse((await api(server, 'GET', route(repo))).json).files
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      expect(file.startsWith('/')).toBe(false)
      expect(file.split('/')).not.toContain('..')
    }
  })

  it('uses the default limit, caps a huge limit at the maximum, and refuses a bad one', async () => {
    await put(plain, Object.fromEntries(Array.from({ length: 230 }, (_, n) => [`f${String(n).padStart(3, '0')}.txt`, ''])))
    expect(FileListResponse.parse((await api(server, 'GET', route(plain))).json).files).toHaveLength(50)
    expect(FileListResponse.parse((await api(server, 'GET', route(plain, '&limit=9999'))).json).files).toHaveLength(200)
    expect(FileListResponse.parse((await api(server, 'GET', route(plain, '&limit=3'))).json).files).toHaveLength(3)
    expect((await api(server, 'GET', route(plain, '&limit=0'))).status).toBe(400)
    expect((await api(server, 'GET', route(plain, '&limit=abc'))).status).toBe(400)
    expect((await api(server, 'GET', route(plain, '&limit=1.5'))).status).toBe(400)
  })

  it('lists files only for a request that comes from this machine, not one that went through a proxy', async () => {
    const proxied = await fetch(`${server.url}${route(repo)}`, { headers: { 'x-forwarded-for': '203.0.113.7' } })
    expect(proxied.status).toBe(403)
    expect(await proxied.text()).toContain('come from this machine')
    expect((await fetch(`${server.url}${route(repo)}`)).status).toBe(200)
  })

  it('refuses a relative cwd, a missing cwd parameter, a folder that does not exist and a file', async () => {
    expect(await api(server, 'GET', route('repo'))).toEqual({ status: 400, json: { error: { code: 'bad-request', message: 'cwd must be an absolute path' } } })
    expect((await api(server, 'GET', '/api/files')).status).toBe(400)
    expect((await api(server, 'GET', route(join(dir, 'nope')))).status).toBe(404)
    expect((await api(server, 'GET', route(join(repo, 'a.ts')))).status).toBe(404)
  })
})


describe('GET /api/sessions/:id/project-files', () => {
  it('lists a session project one directory at a time and confines traversal to its root', async () => {
    await symlink(dir, join(repo, 'outside'))
    const server = await startServer(join(dir, 'mishu'))
    try {
      const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: repo })
      const session = SessionView.parse(created.json)
      const location = '/api/sessions/' + session.id + '/project-files'
      const list = (path: string) => api(server, 'GET', location + '?' + new URLSearchParams({ path }).toString())
      const root = await list('.')
      expect(root.status).toBe(200)
      const names = ProjectDirectory.parse(root.json).entries.map((entry) => entry.name)
      expect(names).toContain('untracked.md')
      expect(names).not.toContain('b.ts')
      expect(names).not.toContain('outside')
      expect(ProjectDirectory.parse((await list('src')).json).entries).toEqual([
        { name: 'deep', kind: 'directory' },
        { name: 'b.ts', kind: 'file' },
      ])
      expect((await list('outside')).status).toBe(403)
      expect((await list('..')).status).toBe(400)
    } finally {
      await server.close()
    }
  })
})
