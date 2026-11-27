import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CheckpointStore } from '../src/checkpoints.ts'
import type { SnapshotResult } from '../src/checkpoints.ts'

let scratch = ''
let storeDir = ''
let counter = 0

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'mishu-checkpoints-')))
  storeDir = join(scratch, 'store')
  counter = 0
})
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

function userEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) if (!name.startsWith('GIT_')) env[name] = value
  return {
    ...env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'user',
    GIT_AUTHOR_EMAIL: 'user@example.com',
    GIT_COMMITTER_NAME: 'user',
    GIT_COMMITTER_EMAIL: 'user@example.com',
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: userEnv(), encoding: 'utf8' })
}

async function folder(name = 'work'): Promise<string> {
  counter += 1
  const dir = join(scratch, `${name}-${String(counter)}`)
  await mkdir(dir, { recursive: true })
  return dir
}

async function repo(): Promise<string> {
  const dir = await folder('repo')
  git(dir, 'init', '-q', '-b', 'main')
  return dir
}

async function put(dir: string, path: string, text: string): Promise<void> {
  await mkdir(join(dir, path, '..'), { recursive: true })
  await writeFile(join(dir, path), text)
}

async function state(dir: string, prefix = ''): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const name of (await readdir(join(dir, prefix))).sort()) {
    if (name === '.git') continue
    const path = prefix === '' ? name : `${prefix}/${name}`
    const info = await lstat(join(dir, path))
    if (info.isSymbolicLink()) out[path] = `link:${await readlink(join(dir, path))}`
    else if (info.isDirectory()) {
      out[path] = 'dir'
      Object.assign(out, await state(dir, path))
    } else out[path] = `${info.mode & 0o111 ? 'exec' : 'file'}:${(await readFile(join(dir, path))).toString('latin1')}`
  }
  return out
}

function store(options: Partial<ConstructorParameters<typeof CheckpointStore>[0]> = {}): CheckpointStore {
  return new CheckpointStore({ dir: storeDir, neverRoots: [], ...options })
}

async function take(checkpoints: CheckpointStore, sessionId: string, cwd: string): Promise<string> {
  const result = await checkpoints.snapshot(sessionId, cwd)
  if (!result.ok) throw new Error(result.why)
  return result.snapshot
}

function snapshotOf(result: SnapshotResult): string {
  if (!result.ok) throw new Error(result.why)
  return result.snapshot
}

function shadowGit(root: string, ...args: string[]): string {
  const gitDir = join(storeDir, `${createHash('sha1').update(root).digest('hex')}.git`)
  return git(scratch, `--git-dir=${gitDir}`, ...args)
}

describe('CheckpointStore in a folder that is not a repository', () => {
  it('restores modified, added, deleted files and new directories, and the undo point restores back', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    await put(dir, 'b.txt', 'two')
    await put(dir, 'keep/c.txt', 'three')
    const checkpoints = store()
    const first = await state(dir)
    const snapshot = await take(checkpoints, 's1', dir)

    await put(dir, 'a.txt', 'changed')
    await rm(join(dir, 'b.txt'))
    await put(dir, 'new/deep/er/f.txt', 'fresh')
    await put(dir, 'keep/d.txt', 'extra')
    const second = await state(dir)

    expect(await checkpoints.preview(dir, snapshot)).toEqual({
      state: 'restorable',
      changes: { added: ['keep/d.txt', 'new/deep/er/f.txt'], modified: ['a.txt'], deleted: ['b.txt'], more: 0 },
    })

    const restored = await checkpoints.restore('s1', dir, snapshot)
    expect(restored.changes).toEqual({ added: ['keep/d.txt', 'new/deep/er/f.txt'], modified: ['a.txt'], deleted: ['b.txt'], more: 0 })
    expect(await state(dir)).toEqual(first)
    expect(await checkpoints.preview(dir, snapshot)).toEqual({ state: 'unchanged' })

    await checkpoints.restore('s1', dir, snapshotOf(restored.undo))
    expect(await state(dir)).toEqual(second)
  })

  it('reports unchanged when nothing changed', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    expect(await checkpoints.preview(dir, snapshot)).toEqual({ state: 'unchanged' })
    const restored = await checkpoints.restore('s1', dir, snapshot)
    expect(restored.changes).toEqual({ added: [], modified: [], deleted: [], more: 0 })
    expect(restored.undo.ok).toBe(true)
  })

  it('keeps the executable bit and symlinks, and handles a file turning into a directory and back', async () => {
    const dir = await folder()
    await put(dir, 'run.sh', '#!/bin/sh\n')
    await chmod(join(dir, 'run.sh'), 0o755)
    await put(dir, 'plain.txt', 'plain')
    await symlink('plain.txt', join(dir, 'link'))
    await put(dir, 'swap', 'was a file')
    await put(dir, 'tree/leaf.txt', 'was a dir')
    const checkpoints = store()
    const first = await state(dir)
    const snapshot = await take(checkpoints, 's1', dir)

    await chmod(join(dir, 'run.sh'), 0o644)
    await rm(join(dir, 'link'))
    await put(dir, 'link', 'now a plain file')
    await rm(join(dir, 'swap'))
    await put(dir, 'swap/inner.txt', 'now a dir')
    await rm(join(dir, 'tree'), { recursive: true })
    await put(dir, 'tree', 'now a file')
    const second = await state(dir)

    const restored = await checkpoints.restore('s1', dir, snapshot)
    expect(await state(dir)).toEqual(first)
    expect((await stat(join(dir, 'run.sh'))).mode & 0o111).not.toBe(0)
    expect(await readlink(join(dir, 'link'))).toBe('plain.txt')

    await checkpoints.restore('s1', dir, snapshotOf(restored.undo))
    expect(await state(dir)).toEqual(second)
  })

  it('restores bytes exactly even with CRLF endings and a .gitattributes that asks for conversion', async () => {
    const dir = await folder()
    await put(dir, '.gitattributes', '* text eol=lf\n')
    await put(dir, 'win.txt', 'a\r\nb\r\n')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    await put(dir, 'win.txt', 'changed')
    await checkpoints.restore('s1', dir, snapshot)
    expect(await readFile(join(dir, 'win.txt'), 'utf8')).toBe('a\r\nb\r\n')
  })

  it('caps the listed paths at 50 and counts the rest', async () => {
    const dir = await folder()
    for (let i = 0; i < 60; i += 1) await put(dir, `f${String(i).padStart(2, '0')}.txt`, 'v1')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    for (let i = 0; i < 60; i += 1) await put(dir, `f${String(i).padStart(2, '0')}.txt`, 'v2')
    const preview = await checkpoints.preview(dir, snapshot)
    expect(preview.state).toBe('restorable')
    if (preview.state !== 'restorable') return
    expect(preview.changes.modified).toHaveLength(50)
    expect(preview.changes.more).toBe(10)
    expect(preview.changes.added).toEqual([])
    expect(preview.changes.deleted).toEqual([])
  })

  it('previews an unknown snapshot as unavailable and rejects a restore from it', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store()
    await take(checkpoints, 's1', dir)
    const unknown = 'a'.repeat(40)
    const preview = await checkpoints.preview(dir, unknown)
    expect(preview.state).toBe('unavailable')
    expect((await checkpoints.preview(dir, '--output=/x')).state).toBe('unavailable')
    await expect(checkpoints.restore('s1', dir, unknown)).rejects.toThrow()
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one')
  })

  it('a snapshot from another folder is unavailable here', async () => {
    const one = await folder()
    const two = await folder()
    await put(one, 'a.txt', 'one')
    await put(two, 'b.txt', 'two')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', one)
    expect((await checkpoints.preview(two, snapshot)).state).toBe('unavailable')
  })

  it('leaves the folder alone when two snapshots run at once', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store()
    const results = await Promise.all([1, 2, 3, 4].map((n) => checkpoints.snapshot(`s${String(n)}`, dir)))
    expect(results.every((result) => result.ok)).toBe(true)
    const same = await Promise.all([1, 2, 3].map(() => checkpoints.snapshot('same', dir)))
    expect(same.every((result) => result.ok)).toBe(true)
    expect(new Set(same.map(snapshotOf)).size).toBe(3)
  })
})

describe('CheckpointStore in a git repository', () => {
  it('applies .gitignore: an ignored file is never snapshotted, deleted or overwritten', async () => {
    const dir = await repo()
    await put(dir, '.gitignore', '*.log\nbuild/\n')
    await put(dir, 'src/a.txt', 'one')
    await put(dir, 'debug.log', 'log v1')
    await put(dir, 'build/out.js', 'out v1')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    expect(shadowGit(dir, 'ls-tree', '-r', '--name-only', snapshot).split('\n').filter(Boolean).sort()).toEqual(['.gitignore', 'src/a.txt'])

    await put(dir, 'debug.log', 'log v2')
    await put(dir, 'build/out.js', 'out v2')
    await put(dir, 'src/cache.log', 'cache')
    expect(await checkpoints.preview(dir, snapshot)).toEqual({ state: 'unchanged' })

    await put(dir, 'src/a.txt', 'two')
    await put(dir, 'src/b.txt', 'new')
    await checkpoints.restore('s1', dir, snapshot)
    expect(await readFile(join(dir, 'src/a.txt'), 'utf8')).toBe('one')
    await expect(stat(join(dir, 'src/b.txt'))).rejects.toThrow()
    expect(await readFile(join(dir, 'debug.log'), 'utf8')).toBe('log v2')
    expect(await readFile(join(dir, 'build/out.js'), 'utf8')).toBe('out v2')
    expect(await readFile(join(dir, 'src/cache.log'), 'utf8')).toBe('cache')
  })

  it('keeps a directory that still holds an ignored file when its tracked files are removed', async () => {
    const dir = await repo()
    await put(dir, '.gitignore', '*.log\n')
    await put(dir, 'keep.txt', 'k')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    await put(dir, 'sub/tracked.txt', 't')
    await put(dir, 'sub/cache.log', 'c')
    await checkpoints.restore('s1', dir, snapshot)
    await expect(stat(join(dir, 'sub/tracked.txt'))).rejects.toThrow()
    expect(await readFile(join(dir, 'sub/cache.log'), 'utf8')).toBe('c')
  })

  it('a file ignored by the parent .gitignore is not snapshotted from a subfolder, and only the subfolder is restored', async () => {
    const dir = await repo()
    await put(dir, '.gitignore', '*.secret\n')
    await put(dir, 'top.txt', 'top v1')
    await put(dir, 'sub/a.txt', 'a v1')
    await put(dir, 'sub/x.secret', 'secret v1')
    const sub = join(dir, 'sub')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', sub)
    expect(shadowGit(dir, 'ls-tree', '-r', '--name-only', snapshot).split('\n').filter(Boolean)).toEqual(['sub/a.txt'])

    await put(dir, 'top.txt', 'top v2')
    await put(dir, 'sub/a.txt', 'a v2')
    await put(dir, 'sub/n.txt', 'new')
    await put(dir, 'sub/x.secret', 'secret v2')
    expect(await checkpoints.preview(sub, snapshot)).toEqual({
      state: 'restorable',
      changes: { added: ['n.txt'], modified: ['a.txt'], deleted: [], more: 0 },
    })

    await checkpoints.restore('s1', sub, snapshot)
    expect(await readFile(join(dir, 'top.txt'), 'utf8')).toBe('top v2')
    expect(await readFile(join(dir, 'sub/a.txt'), 'utf8')).toBe('a v1')
    expect(await readFile(join(dir, 'sub/x.secret'), 'utf8')).toBe('secret v2')
    await expect(stat(join(dir, 'sub/n.txt'))).rejects.toThrow()
  })

  it('snapshots and restores a folder that the enclosing repository ignores as a whole', async () => {
    const dir = await repo()
    await put(dir, '.gitignore', 'scratch/\n')
    const sub = join(dir, 'scratch', 'work')
    await put(sub, 'a.txt', 'a v1')
    await put(sub, '.gitignore', '*.tmp\n')
    await put(sub, 'x.tmp', 'ignored v1')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', sub)
    expect(shadowGit(sub, 'ls-tree', '-r', '--name-only', snapshot).split('\n').filter(Boolean)).toEqual(['.gitignore', 'a.txt'])
    await put(sub, 'a.txt', 'a v2')
    await put(sub, 'x.tmp', 'ignored v2')
    await checkpoints.restore('s1', sub, snapshot)
    expect(await readFile(join(sub, 'a.txt'), 'utf8')).toBe('a v1')
    expect(await readFile(join(sub, 'x.tmp'), 'utf8')).toBe('ignored v2')
  })

  it('drops a file from the next snapshot once .gitignore starts ignoring it', async () => {
    const dir = await repo()
    await put(dir, 'a.txt', 'a')
    await put(dir, 'secret.env', 'token')
    const checkpoints = store()
    const first = await take(checkpoints, 's1', dir)
    expect(shadowGit(dir, 'ls-tree', '-r', '--name-only', first).split('\n').filter(Boolean)).toEqual(['a.txt', 'secret.env'])
    await put(dir, '.gitignore', '*.env\n')
    const second = await take(checkpoints, 's1', dir)
    expect(shadowGit(dir, 'ls-tree', '-r', '--name-only', second).split('\n').filter(Boolean)).toEqual(['.gitignore', 'a.txt'])
  })

  it('does not touch the user repository: status, refs and the index file stay the same', async () => {
    const dir = await repo()
    await put(dir, 'tracked.txt', 'v1')
    await put(dir, '.gitignore', 'ignored.txt\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'first')
    await put(dir, 'tracked.txt', 'v2')
    await put(dir, 'untracked.txt', 'u')
    git(dir, 'status', '--porcelain')
    const indexBefore = await readFile(join(dir, '.git', 'index'))
    const refsBefore = git(dir, 'for-each-ref')
    const statusBefore = git(dir, 'status', '--porcelain')
    const indexAfterStatus = await readFile(join(dir, '.git', 'index'))
    expect(indexAfterStatus.equals(indexBefore)).toBe(true)

    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    await put(dir, 'tracked.txt', 'v3')
    await put(dir, 'later.txt', 'l')
    await rm(join(dir, 'untracked.txt'))
    await checkpoints.restore('s1', dir, snapshot)

    expect((await readFile(join(dir, '.git', 'index'))).equals(indexBefore)).toBe(true)
    expect(git(dir, 'for-each-ref')).toBe(refsBefore)
    expect(git(dir, 'status', '--porcelain')).toBe(statusBefore)
    expect(git(dir, 'rev-list', '--all', '--count').trim()).toBe('1')
  })

  it('does not break on a nested git repository and leaves it alone', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    await put(dir, 'inner/file.txt', 'inner v1')
    git(join(dir, 'inner'), 'init', '-q', '-b', 'main')
    git(join(dir, 'inner'), 'add', '.')
    git(join(dir, 'inner'), 'commit', '-q', '-m', 'inner')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    expect(shadowGit(dir, 'ls-tree', '-r', '--name-only', snapshot).split('\n').filter(Boolean)).toEqual(['a.txt'])

    await put(dir, 'a.txt', 'two')
    await put(dir, 'inner/file.txt', 'inner v2')
    expect(await checkpoints.preview(dir, snapshot)).toEqual({
      state: 'restorable',
      changes: { added: [], modified: ['a.txt'], deleted: [], more: 0 },
    })
    await checkpoints.restore('s1', dir, snapshot)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one')
    expect(await readFile(join(dir, 'inner/file.txt'), 'utf8')).toBe('inner v2')
    expect(git(join(dir, 'inner'), 'status', '--porcelain').trim()).toBe('M file.txt')
  })

  it('a nested repository inside a user repository is also left alone', async () => {
    const dir = await repo()
    await put(dir, 'a.txt', 'one')
    await put(dir, 'vendor/lib/x.txt', 'x')
    git(join(dir, 'vendor/lib'), 'init', '-q', '-b', 'main')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)
    await put(dir, 'vendor/lib/x.txt', 'y')
    await put(dir, 'a.txt', 'two')
    await checkpoints.restore('s1', dir, snapshot)
    expect(await readFile(join(dir, 'vendor/lib/x.txt'), 'utf8')).toBe('y')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('one')
  })
})

describe('CheckpointStore sessions and the environment', () => {
  it('keeps one chain per session on one root', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store()
    const s1a = await take(checkpoints, 's1', dir)
    await put(dir, 'a.txt', 'two')
    const s2a = await take(checkpoints, 's2', dir)
    await put(dir, 'a.txt', 'three')
    const s1b = await take(checkpoints, 's1', dir)

    expect(shadowGit(dir, 'rev-list', 'refs/mishu/s1').trim().split('\n')).toEqual([s1b, s1a])
    expect(shadowGit(dir, 'rev-list', 'refs/mishu/s2').trim().split('\n')).toEqual([s2a])
    expect(shadowGit(dir, 'rev-parse', `${s1a}^{tree}`)).not.toBe(shadowGit(dir, 'rev-parse', `${s2a}^{tree}`))
    const files = await readdir(join(storeDir, `${createHash('sha1').update(dir).digest('hex')}.git`))
    expect(files).toContain('index-s1')
    expect(files).toContain('index-s2')
  })

  it('forget drops the session ref and index and keeps the others', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store()
    await take(checkpoints, 's1', dir)
    await take(checkpoints, 's2', dir)
    await checkpoints.forget('s1')
    const refs = shadowGit(dir, 'for-each-ref', '--format=%(refname)').trim().split('\n')
    expect(refs).toEqual(['refs/mishu/s2'])
    const files = await readdir(join(storeDir, `${createHash('sha1').update(dir).digest('hex')}.git`))
    expect(files).not.toContain('index-s1')
    expect(files).toContain('index-s2')
    await store({ dir: join(scratch, 'nothing-here') }).forget('s1')
  })

  it('uses a safe name for a session id that is not a plain id', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store()
    const snapshot = await take(checkpoints, '../../x y.lock', dir)
    expect(await checkpoints.preview(dir, snapshot)).toEqual({ state: 'unchanged' })
    await checkpoints.forget('../../x y.lock')
    expect(shadowGit(dir, 'for-each-ref').trim()).toBe('')
  })

  it('is not changed by a bogus GIT_DIR, GIT_WORK_TREE or GIT_INDEX_FILE in the process environment', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const keep = { dir: process.env['GIT_DIR'], tree: process.env['GIT_WORK_TREE'], index: process.env['GIT_INDEX_FILE'] }
    process.env['GIT_DIR'] = join(scratch, 'bogus-git-dir')
    process.env['GIT_WORK_TREE'] = join(scratch, 'bogus-tree')
    process.env['GIT_INDEX_FILE'] = join(scratch, 'bogus-index')
    try {
      const checkpoints = store()
      const snapshot = await take(checkpoints, 's1', dir)
      await put(dir, 'a.txt', 'two')
      await put(dir, 'b.txt', 'new')
      expect((await checkpoints.preview(dir, snapshot)).state).toBe('restorable')
      await checkpoints.restore('s1', dir, snapshot)
      expect(await state(dir)).toEqual({ 'a.txt': 'file:one' })
    } finally {
      for (const [name, value] of [['GIT_DIR', keep.dir], ['GIT_WORK_TREE', keep.tree], ['GIT_INDEX_FILE', keep.index]] as const) {
        if (value === undefined) Reflect.deleteProperty(process.env, name)
        else process.env[name] = value
      }
    }
    await expect(stat(join(scratch, 'bogus-git-dir'))).rejects.toThrow()
  })

  it('refuses a folder in neverRoots, including the defaults, and a missing folder', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const refusing = store({ neverRoots: [dir] })
    const result = await refusing.snapshot('s1', dir)
    expect(result.ok).toBe(false)
    await expect(refusing.restore('s1', dir, 'a'.repeat(40))).rejects.toThrow()
    expect((await refusing.preview(dir, 'a'.repeat(40))).state).toBe('unavailable')

    const defaults = new CheckpointStore({ dir: storeDir })
    expect((await defaults.snapshot('s1', homedir())).ok).toBe(false)
    expect((await defaults.snapshot('s1', '/')).ok).toBe(false)
    expect((await defaults.snapshot('s1', tmpdir())).ok, 'the temp folder itself is too broad, a folder inside it is not').toBe(false)
    expect((await defaults.snapshot('s1', dir)).ok).toBe(true)

    const missing = await store().snapshot('s1', join(scratch, 'does-not-exist'))
    expect(missing.ok).toBe(false)
  })

  it('says so when git is not installed', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const checkpoints = store({ env: { PATH: '' } })
    expect(await checkpoints.snapshot('s1', dir)).toEqual({ ok: false, why: 'git is not installed' })
    expect(await checkpoints.snapshot('s1', dir)).toEqual({ ok: false, why: 'git is not installed' })
    expect(await checkpoints.preview(dir, 'a'.repeat(40))).toEqual({ state: 'unavailable', why: 'git is not installed' })
    await expect(checkpoints.restore('s1', dir, 'a'.repeat(40))).rejects.toThrow('git is not installed')
  })

  it('kills a slow git, then refuses the folder at once as too large', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    const shims = await folder('shim')
    await writeFile(join(shims, 'git'), `#!/bin/sh\nfor a in "$@"; do if [ "$a" = add ]; then sleep 60; fi; done\nexec ${realGit} "$@"\n`)
    await chmod(join(shims, 'git'), 0o755)
    const checkpoints = store({ env: { ...process.env, PATH: `${shims}:${process.env['PATH'] ?? ''}` }, gitTimeoutMs: 1500 })

    const started = Date.now()
    expect(await checkpoints.snapshot('s1', dir)).toEqual({ ok: false, why: 'the folder took too long to snapshot' })
    expect(Date.now() - started).toBeLessThan(10_000)
    const marker = join(storeDir, `${createHash('sha1').update(dir).digest('hex')}.git`, 'too-large')
    expect((await stat(marker)).isFile()).toBe(true)

    const again = Date.now()
    expect(await checkpoints.snapshot('s1', dir)).toEqual({ ok: false, why: 'this folder is too large to snapshot' })
    expect(Date.now() - again).toBeLessThan(1000)
    const fresh = await store().snapshot('s2', dir)
    expect(fresh).toEqual({ ok: false, why: 'this folder is too large to snapshot' })
  }, 30_000)

  it('refuses a snapshot whose tree holds an unsafe path before touching the disk', async () => {
    const dir = await folder()
    await put(dir, 'a.txt', 'one')
    const outside = await folder('outside')
    await put(outside, 'victim.txt', 'keep me')
    const checkpoints = store()
    await take(checkpoints, 's1', dir)

    const execInput = (args: string[], input: string): string =>
      execFileSync('git', [`--git-dir=${join(storeDir, `${createHash('sha1').update(dir).digest('hex')}.git`)}`, ...args], { env: userEnv(), input, encoding: 'utf8' }).trim()
    const blob = execInput(['hash-object', '-w', '--stdin'], 'one')
    const bad = execInput(['hash-object', '-w', '--stdin'], 'evil')
    const inner = execInput(['mktree'], `100644 blob ${bad}\t..\n`)
    const root = execInput(['mktree'], `040000 tree ${inner}\tsub\n100644 blob ${blob}\ta.txt\n`)
    const commit = execInput(['commit-tree', root, '-m', 'crafted'], '')

    await put(dir, 'a.txt', 'two')
    await expect(checkpoints.restore('s1', dir, commit)).rejects.toThrow(/unsafe path/)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('two')
    expect(await readFile(join(outside, 'victim.txt'), 'utf8')).toBe('keep me')
  })

  it('never writes through a symbolic link that replaced a folder', async () => {
    const dir = await folder()
    const outside = await folder('outside')
    await put(dir, 'link/inner.txt', 'in')
    const checkpoints = store()
    const snapshot = await take(checkpoints, 's1', dir)

    await rm(join(dir, 'link'), { recursive: true })
    await symlink(outside, join(dir, 'link'))
    await put(outside, 'inner.txt', 'outside original')
    await checkpoints.restore('s1', dir, snapshot)
    expect((await lstat(join(dir, 'link'))).isDirectory()).toBe(true)
    expect(await readFile(join(outside, 'inner.txt'), 'utf8')).toBe('outside original')
  })
})
