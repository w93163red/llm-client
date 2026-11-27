import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WHY_CLEANED_UP } from '../src/checkpoint-retention.ts'
import { CheckpointStore } from '../src/checkpoints.ts'
import type { CleanupRequest } from '../src/checkpoints.ts'

let scratch = ''
let storeDir = ''
let counter = 0
let skew = 0

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'mishu-cleanup-')))
  storeDir = join(scratch, 'store')
  counter = 0
  skew = 0
})
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

function userEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) if (!name.startsWith('GIT_')) env[name] = value
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'u', GIT_AUTHOR_EMAIL: 'u@example.com', GIT_COMMITTER_NAME: 'u', GIT_COMMITTER_EMAIL: 'u@example.com' }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: userEnv(), encoding: 'utf8' })
}

function shadowDir(root: string): string {
  return join(storeDir, `${createHash('sha1').update(root).digest('hex')}.git`)
}

function shadowGit(root: string, ...args: string[]): string {
  return git(scratch, `--git-dir=${shadowDir(root)}`, ...args)
}

async function folder(): Promise<string> {
  counter += 1
  const dir = join(scratch, `work-${String(counter)}`)
  await mkdir(dir, { recursive: true })
  return dir
}

async function put(dir: string, path: string, text: string): Promise<void> {
  await writeFile(join(dir, path), text)
}

function noise(): string {
  return randomBytes(60_000).toString('base64')
}

function store(options: Partial<ConstructorParameters<typeof CheckpointStore>[0]> = {}): CheckpointStore {
  return new CheckpointStore({ dir: storeDir, neverRoots: [], clock: () => Date.now() + skew, ...options })
}

function hoursPass(hours: number): void {
  skew += hours * 3_600_000
}

async function take(checkpoints: CheckpointStore, sessionId: string, cwd: string): Promise<string> {
  const result = await checkpoints.snapshot(sessionId, cwd)
  if (!result.ok) throw new Error(result.why)
  return result.snapshot
}

function keeping(snapshots: readonly string[], sessions: readonly string[], folders: readonly string[] = []): CleanupRequest {
  return { snapshots: new Set(snapshots), sessions: new Set(sessions), folders }
}

function has(root: string, snapshot: string): boolean {
  try {
    shadowGit(root, 'cat-file', '-e', `${snapshot}^{commit}`)
    return true
  } catch {
    return false
  }
}

describe('CheckpointStore.cleanup', () => {
  it('drops the snapshots no session reaches, shrinks the store, and every kept snapshot still restores', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'big.txt', noise())
    await put(dir, 'a.txt', 'one')
    const dead = await take(checkpoints, 's1', dir)
    await put(dir, 'big.txt', noise())
    await put(dir, 'a.txt', 'two')
    const first = await take(checkpoints, 's1', dir)
    await put(dir, 'a.txt', 'three')
    const second = await take(checkpoints, 's2', dir)
    await put(dir, 'a.txt', 'now')
    hoursPass(2)

    const report = await checkpoints.cleanup(keeping([first, second], ['s1', 's2']))

    expect(has(dir, dead)).toBe(false)
    expect(has(dir, first)).toBe(true)
    expect(has(dir, second)).toBe(true)
    expect(report.keptSnapshots).toBe(2)
    expect(report.bytesAfter).toBeLessThan(report.bytesBefore)
    expect(report.problems).toEqual([])
    expect(shadowGit(dir, 'count-objects', '-v')).toMatch(/^count: 0$/m)
    expect(await checkpoints.preview(dir, dead)).toEqual({ state: 'unavailable', why: WHY_CLEANED_UP })
    await checkpoints.restore('s1', dir, first)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('two')
    await checkpoints.restore('s2', dir, second)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('three')
    expect(shadowGit(dir, 'fsck', '--no-dangling')).toBe('')
  })

  it('cuts the parent chain at a kept snapshot, so an old snapshot of the same session goes while the next snapshot still chains', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', noise())
    const old = await take(checkpoints, 's1', dir)
    await put(dir, 'a.txt', noise())
    const kept = await take(checkpoints, 's1', dir)

    hoursPass(2)
    await checkpoints.cleanup(keeping([kept], ['s1']))
    expect(has(dir, old)).toBe(false)

    await put(dir, 'a.txt', 'after')
    const next = await take(checkpoints, 's1', dir)
    expect(shadowGit(dir, 'rev-list', '--max-count=2', next).trim().split('\n')).toEqual([next, kept])
    await put(dir, 'a.txt', 'changed again')
    await checkpoints.restore('s1', dir, kept)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).not.toBe('after')
    await checkpoints.cleanup(keeping([kept, next], ['s1']))
    expect(shadowGit(dir, 'fsck', '--no-dangling')).toBe('')
  })

  it('removes the shadow folder when no snapshot is kept, and the next snapshot starts it again', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const snapshot = await take(checkpoints, 's1', dir)
    await checkpoints.forget('s1')
    hoursPass(2)

    const report = await checkpoints.cleanup(keeping([], []))
    expect(report.removedFolders).toBe(1)
    expect(await readdir(storeDir)).toEqual([])
    expect(await checkpoints.preview(dir, snapshot)).toEqual({ state: 'unavailable', why: WHY_CLEANED_UP })

    const again = await take(checkpoints, 's1', dir)
    expect(await checkpoints.preview(dir, again)).toEqual({ state: 'unchanged' })
  })

  it('removes the shadow folder of a working folder that was deleted, and keeps one whose parent is missing too', async () => {
    const gone = await folder()
    const away = await folder()
    const checkpoints = store()
    await put(gone, 'a.txt', 'one')
    await put(away, 'a.txt', 'one')
    const goneSnapshot = await take(checkpoints, 's1', gone)
    const awaySnapshot = await take(checkpoints, 's2', away)
    await rm(gone, { recursive: true })
    const parent = join(scratch, 'mount')
    await mkdir(join(parent, 'vol'), { recursive: true })
    const mounted = join(parent, 'vol')
    await put(mounted, 'a.txt', 'one')
    const mountedSnapshot = await take(checkpoints, 's3', mounted)
    await rm(parent, { recursive: true })

    const report = await checkpoints.cleanup(keeping([goneSnapshot, awaySnapshot, mountedSnapshot], ['s1', 's2', 's3']))
    expect(report.removedFolders).toBe(1)
    expect((await readdir(storeDir)).sort()).toEqual([shadowDir(away), shadowDir(mounted)].map((path) => path.slice(storeDir.length + 1)).sort())
  })

  it('writes the root of a shadow folder that predates the root file, from the session folders', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const snapshot = await take(checkpoints, 's1', dir)
    await rm(join(shadowDir(dir), 'mishu-root'))

    await checkpoints.cleanup(keeping([snapshot], ['s1'], [dir]))
    expect(await readFile(join(shadowDir(dir), 'mishu-root'), 'utf8')).toBe(dir)
  })

  it('keeps the blobs of the index of a kept session, so the next snapshot does not hit a missing object', async () => {
    const dir = await folder()
    const checkpoints = store()
    const longAgo = new Date('2020-01-01T00:00:00Z')
    await put(dir, 'a.txt', noise())
    await put(dir, 'b.txt', 'small')
    const first = await take(checkpoints, 's1', dir)
    await put(dir, 'a.txt', noise())
    await utimes(join(dir, 'a.txt'), longAgo, longAgo)
    const second = await take(checkpoints, 's1', dir)
    hoursPass(2)

    await checkpoints.cleanup(keeping([first], ['s1']))
    expect(has(dir, second)).toBe(false)

    const after = await take(checkpoints, 's1', dir)
    expect(await checkpoints.preview(dir, after)).toEqual({ state: 'unchanged' })
    await put(dir, 'b.txt', 'edited')
    await put(dir, 'a.txt', 'edited too')
    await checkpoints.restore('s1', dir, after)
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('small')
    expect((await readFile(join(dir, 'a.txt'), 'utf8')).length).toBeGreaterThan(1000)
  })

  it('drops the index and the tip of a session that is not kept, and keeps those of a kept one', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const a = await take(checkpoints, 's1', dir)
    const b = await take(checkpoints, 's2', dir)
    await writeFile(join(shadowDir(dir), 'index-tmp-0123456789abcdef'), 'x')
    await writeFile(join(shadowDir(dir), 'index-s2.lock'), 'x')
    await checkpoints.cleanup(keeping([a, b], ['s2']))
    expect(await readdir(shadowDir(dir))).not.toContain('index-tmp-0123456789abcdef')
    expect(await readdir(shadowDir(dir))).not.toContain('index-s2.lock')
    expect(await readdir(shadowDir(dir))).not.toContain('index-s1')
    expect(await readdir(shadowDir(dir))).toContain('index-s2')
    expect(shadowGit(dir, 'for-each-ref', '--format=%(refname)', 'refs/mishu').trim()).toBe('refs/mishu/s2')
  })

  it('keeps a snapshot taken a moment ago even when the live set does not know it yet', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const fresh = await take(checkpoints, 's1', dir)
    await checkpoints.cleanup(keeping([], ['s1']))
    expect(has(dir, fresh)).toBe(true)
    expect(await checkpoints.preview(dir, fresh)).toEqual({ state: 'unchanged' })
  })

  it('runs one at a time: a second call while one runs gets the same run', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const snapshot = await take(checkpoints, 's1', dir)
    const first = checkpoints.cleanup(keeping([snapshot], ['s1']))
    const second = checkpoints.cleanup(keeping([], []))
    expect(second).toBe(first)
    await first
    expect(has(dir, snapshot)).toBe(true)
  })

  it('never interleaves with a snapshot, a preview or a restore of the same folder', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', noise())
    await put(dir, 'b.txt', 'one')
    const base = await take(checkpoints, 's1', dir)
    await put(dir, 'b.txt', 'two')

    const cleaning = checkpoints.cleanup(keeping([base], ['s1'], [dir]))
    const previewing = checkpoints.preview(dir, base)
    const restoring = checkpoints.restore('s1', dir, base)
    const snapshotting = checkpoints.snapshot('s1', dir)
    const [report, preview, restored, snapshot] = await Promise.all([cleaning, previewing, restoring, snapshotting])

    expect(report.problems).toEqual([])
    expect(preview).toMatchObject({ state: 'restorable' })
    expect(restored.undo.ok).toBe(true)
    expect(restored.changes.modified).toEqual(['b.txt'])
    expect(snapshot.ok).toBe(true)
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('one')
    if (restored.undo.ok) {
      hoursPass(2)
      await checkpoints.cleanup(keeping([base, restored.undo.snapshot], ['s1'], [dir]))
      expect(has(dir, restored.undo.snapshot)).toBe(true)
      expect(has(dir, snapshot.ok ? snapshot.snapshot : base)).toBe(false)
      await checkpoints.restore('s1', dir, restored.undo.snapshot)
      expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('two')
    }
    expect(shadowGit(dir, 'fsck', '--no-dangling')).toBe('')
  })

  it('stops between folders when told to yield, when the budget is spent and after close', async () => {
    const one = await folder()
    const two = await folder()
    const checkpoints = store()
    await put(one, 'a.txt', 'one')
    await put(two, 'a.txt', 'one')
    const a = await take(checkpoints, 's1', one)
    const b = await take(checkpoints, 's2', two)
    const request = keeping([a, b], ['s1', 's2'])

    let asked = 0
    const yielded = await checkpoints.cleanup({ ...request, yieldIf: () => (asked += 1) > 1 })
    expect(yielded.stopped).toBe(true)
    expect(has(one, a) && has(two, b)).toBe(true)

    expect((await store({ cleanupBudgetMs: -1 }).cleanup(request)).stopped).toBe(true)
    const closing = store()
    closing.close()
    expect((await closing.cleanup(request)).stopped).toBe(true)
    expect((await checkpoints.cleanup(request)).stopped).toBe(false)
  })

  it('reports a folder that git cannot clean as a problem and goes on to the next', async () => {
    const broken = await folder()
    const fine = await folder()
    const checkpoints = store()
    await put(broken, 'a.txt', 'one')
    await put(fine, 'a.txt', 'one')
    const a = await take(checkpoints, 's1', broken)
    const b = await take(checkpoints, 's2', fine)
    await writeFile(join(shadowDir(broken), 'config'), '[core\n')

    const report = await checkpoints.cleanup(keeping([a, b], ['s1', 's2']))
    expect(report.problems).toHaveLength(1)
    expect(report.problems[0]).toContain(createHash('sha1').update(broken).digest('hex'))
    expect(report.keptSnapshots).toBe(1)
    expect(has(fine, b)).toBe(true)
  })

  it('drops the tip of a kept session when the tip snapshot is not live, and the next snapshot still works', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const old = await take(checkpoints, 's1', dir)
    await put(dir, 'a.txt', 'two')
    const tip = await take(checkpoints, 's1', dir)
    hoursPass(2)
    await checkpoints.cleanup(keeping([old], ['s1']))
    expect(has(dir, tip)).toBe(false)
    expect(shadowGit(dir, 'for-each-ref', '--format=%(refname)', 'refs/mishu').trim()).toBe('')
    const next = await take(checkpoints, 's1', dir)
    expect(await checkpoints.preview(dir, next)).toEqual({ state: 'unchanged' })
  })

  it('writes the root again when a snapshot finds a shadow folder without one', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    await take(checkpoints, 's1', dir)
    await rm(join(shadowDir(dir), 'mishu-root'))
    await take(checkpoints, 's1', dir)
    expect(await readFile(join(shadowDir(dir), 'mishu-root'), 'utf8')).toBe(dir)
  })

  it('keeps a shadow folder that is marked too large, and removes it when its working folder is gone', async () => {
    const kept = await folder()
    const gone = await folder()
    const checkpoints = store()
    await put(kept, 'a.txt', 'one')
    await put(gone, 'a.txt', 'one')
    await take(checkpoints, 's1', kept)
    await take(checkpoints, 's2', gone)
    await writeFile(join(shadowDir(kept), 'too-large'), '')
    await writeFile(join(shadowDir(gone), 'too-large'), '')
    await rm(gone, { recursive: true })
    hoursPass(2)
    const report = await checkpoints.cleanup(keeping([], []))
    expect(report.removedFolders).toBe(1)
    expect(await readdir(storeDir)).toEqual([`${createHash('sha1').update(kept).digest('hex')}.git`])
  })

  it('stops a folder that runs past the git time limit, reports it and stays usable', async () => {
    const dir = await folder()
    const checkpoints = store({ cleanupTimeoutMs: 1 })
    await put(dir, 'a.txt', 'one')
    const snapshot = await take(checkpoints, 's1', dir)
    const report = await checkpoints.cleanup(keeping([snapshot], ['s1']))
    expect(report.problems).toHaveLength(1)
    expect(report.problems[0]).toMatch(/timed out/)
    expect(await checkpoints.preview(dir, snapshot)).toEqual({ state: 'unchanged' })
  })

  it('stops the git commands of a folder when the store is closed in the middle of a run', async () => {
    const dir = await folder()
    const checkpoints = store()
    await put(dir, 'a.txt', 'one')
    const snapshot = await take(checkpoints, 's1', dir)
    const report = await checkpoints.cleanup({ ...keeping([snapshot], ['s1']), yieldIf: () => { checkpoints.close(); return false } })
    expect(report.stopped).toBe(false)
    expect(report.problems).toHaveLength(1)
    expect(report.problems[0]).toMatch(/was stopped/)
  })

  it('is a no-op on a store that does not exist yet', async () => {
    expect(await store().cleanup(keeping([], []))).toEqual({ folders: 0, removedFolders: 0, keptSnapshots: 0, bytesBefore: 0, bytesAfter: 0, stopped: false, problems: [] })
  })
})
