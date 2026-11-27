import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { FileChanges, FilePreview } from '@mishu/protocol'
import { WHY_CLEANED_UP } from './checkpoint-retention.ts'
import { hasCode } from './jsonl.ts'

export type SnapshotResult = { readonly ok: true; readonly snapshot: string } | { readonly ok: false; readonly why: string; readonly refused?: true }

export interface CheckpointStoreOptions {
  readonly dir: string
  readonly env?: NodeJS.ProcessEnv
  readonly gitTimeoutMs?: number
  readonly cleanupTimeoutMs?: number
  readonly cleanupBudgetMs?: number
  readonly clock?: () => number
  readonly neverRoots?: readonly string[]
}

export interface CleanupRequest {
  readonly snapshots: ReadonlySet<string>
  readonly sessions: ReadonlySet<string>
  readonly folders: readonly string[]
  readonly yieldIf?: () => boolean
}

export interface CleanupReport {
  readonly folders: number
  readonly removedFolders: number
  readonly keptSnapshots: number
  readonly bytesBefore: number
  readonly bytesAfter: number
  readonly stopped: boolean
  readonly problems: readonly string[]
}

const LISTED_LIMIT = 50
const BROAD_FOLDERS = (): readonly string[] => [homedir(), tmpdir(), '/', '/tmp', '/private/tmp', '/Users', '/home', '/var', '/private/var', '/opt', '/usr', '/etc']
const RESOLVE_TTL_MS = 30_000
const DEFAULT_TIMEOUT_MS = 60_000
const CLEANUP_TIMEOUT_MS = 120_000
const CLEANUP_BUDGET_MS = 600_000
const RECENT_MS = 3_600_000
const READY_FILE = 'mishu-ready'
const ROOT_FILE = 'mishu-root'
const KEEP_REF = 'refs/mishu-keep'
const SHALLOW_FILE = 'shallow'
const TEMPORARY_INDEX = /^index-tmp-[0-9a-f]{16}$/
const TOO_LARGE_FILE = 'too-large'
const SNAPSHOT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const PLAIN_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

const WHY_MISSING_GIT = 'git is not installed'
const WHY_TOO_SLOW = 'the folder took too long to snapshot'
const WHY_TOO_LARGE = 'this folder is too large to snapshot'
const WHY_GONE = WHY_CLEANED_UP

const IDENTITY = {
  GIT_AUTHOR_NAME: 'mishu',
  GIT_AUTHOR_EMAIL: 'mishu@localhost',
  GIT_COMMITTER_NAME: 'mishu',
  GIT_COMMITTER_EMAIL: 'mishu@localhost',
}

const GIT_CONFIG = [
  'core.hooksPath=/dev/null',
  'commit.gpgsign=false',
  'gc.auto=0',
  'core.autocrlf=false',
  'core.fsmonitor=false',
  'core.quotepath=off',
  'core.excludesFile=/dev/null',
  'core.fileMode=true',
  'core.symlinks=true',
]

const SHADOW_EXCLUDE = 'node_modules/\n.DS_Store\n'
const SHADOW_ATTRIBUTES = '* -text -ident -filter -working-tree-encoding\n'

async function readRef(path: string): Promise<string | undefined> {
  try {
    const text = (await readFile(path, 'utf8')).trim()
    return SNAPSHOT_ID.test(text) ? text : undefined
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

async function writeRef(path: string, commit: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(temporary, `${commit}\n`)
  await rename(temporary, path)
}

class GitMissingError extends Error {}
class GitTimeoutError extends Error {}
class TooSlowError extends Error {}
class GitFailure extends Error {
  readonly code: number | null
  readonly stderr: string
  constructor(args: readonly string[], code: number | null, stderr: string) {
    super(`git ${args.find((arg) => !arg.startsWith('-')) ?? ''} failed (${code === null ? 'signal' : String(code)}): ${stderr.trim()}`)
    this.code = code
    this.stderr = stderr
  }
}

interface RunOptions {
  readonly cwd: string
  readonly env?: Record<string, string>
  readonly input?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

type GitOptions = Omit<RunOptions, 'cwd'>

interface Shadow {
  readonly gitDir: string
  readonly root: string
  readonly cwd: string
  readonly rel: string
}

type Resolved = { readonly ok: true; readonly shadow: Shadow } | { readonly ok: false; readonly why: string; readonly refused?: true }

interface Change {
  readonly kind: 'added' | 'modified' | 'deleted'
  readonly treePath: string
  readonly path: string
}

function sha1(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

function sessionKey(sessionId: string): string {
  return PLAIN_SESSION_ID.test(sessionId) ? sessionId : sha1(sessionId)
}

function fromRoot(root: string, cwd: string): string {
  return relative(root, cwd).split(sep).join('/')
}

function reason(error: unknown): string {
  if (error instanceof GitMissingError) return WHY_MISSING_GIT
  if (error instanceof TooSlowError) return WHY_TOO_SLOW
  return error instanceof Error ? error.message : String(error)
}

function summarize(changes: readonly Change[]): FileChanges {
  const out: { added: string[]; modified: string[]; deleted: string[]; more: number } = { added: [], modified: [], deleted: [], more: 0 }
  let listed = 0
  for (const change of changes) {
    if (listed >= LISTED_LIMIT) out.more += 1
    else {
      out[change.kind].push(change.path)
      listed += 1
    }
  }
  return out
}

function checkRelativePath(path: string): void {
  const parts = path.split('/')
  const bad = path === '' || isAbsolute(path) || path.includes('\\') || parts.some((part) => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git')
  if (bad) throw new Error(`refusing to restore the unsafe path ${JSON.stringify(path)}`)
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return false
    throw error
  }
}

async function readRoot(gitDir: string): Promise<string | undefined> {
  try {
    const text = (await readFile(join(gitDir, ROOT_FILE), 'utf8')).trim()
    return text === '' ? undefined : text
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

async function folderGone(root: string): Promise<boolean> {
  try {
    await stat(root)
    return false
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) return false
  }
  try {
    await stat(dirname(root))
    return true
  } catch {
    return false
  }
}

async function diskUse(path: string): Promise<number> {
  let entries: Dirent[]
  try {
    entries = await readdir(path, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const entry of entries) {
    const full = join(path, entry.name)
    try {
      const info = await lstat(full)
      total += info.blocks * 512
      if (info.isDirectory()) total += await diskUse(full)
    } catch {
      continue
    }
  }
  return total
}

export class CheckpointStore {
  readonly #dir: string
  readonly #env: NodeJS.ProcessEnv | undefined
  readonly #timeoutMs: number
  readonly #cleanupTimeoutMs: number
  readonly #cleanupBudgetMs: number
  readonly #neverRoots: readonly string[]
  readonly #clock: () => number
  readonly #stopping = new AbortController()
  readonly #recent = new Map<string, number>()
  #cleaning: Promise<CleanupReport> | undefined
  readonly #queues = new Map<string, Promise<void>>()
  readonly #resolved = new Map<string, { readonly value: Resolved; readonly at: number }>()
  #never: Promise<ReadonlySet<string>> | undefined
  #gitMissing = false

  constructor(options: CheckpointStoreOptions) {
    this.#dir = options.dir
    this.#env = options.env
    this.#timeoutMs = options.gitTimeoutMs ?? DEFAULT_TIMEOUT_MS
    this.#cleanupTimeoutMs = options.cleanupTimeoutMs ?? CLEANUP_TIMEOUT_MS
    this.#cleanupBudgetMs = options.cleanupBudgetMs ?? CLEANUP_BUDGET_MS
    this.#clock = options.clock ?? Date.now
    this.#neverRoots = options.neverRoots ?? BROAD_FOLDERS()
  }

  async snapshot(sessionId: string, cwd: string): Promise<SnapshotResult> {
    const resolved = await this.#resolve(cwd)
    if (!resolved.ok) return resolved
    const { shadow } = resolved
    return this.#enqueue(shadow.gitDir, () => this.#snapshotLocked(shadow, sessionId))
  }

  async preview(cwd: string, snapshot: string): Promise<FilePreview> {
    if (!SNAPSHOT_ID.test(snapshot)) return { state: 'unavailable', why: WHY_GONE }
    const resolved = await this.#resolve(cwd)
    if (!resolved.ok) return { state: 'unavailable', why: resolved.why }
    const { shadow } = resolved
    return this.#enqueue(shadow.gitDir, async (): Promise<FilePreview> => {
      try {
        await this.#requireUsable(shadow, snapshot)
        const index = this.#temporaryIndex(shadow)
        let current: string
        try {
          current = await this.#captureTree(shadow, index)
        } finally {
          await this.#removeIndex(index)
        }
        const changes = await this.#diff(shadow, snapshot, current)
        return changes.length === 0 ? { state: 'unchanged' } : { state: 'restorable', changes: summarize(changes) }
      } catch (error) {
        return { state: 'unavailable', why: reason(error) }
      }
    })
  }

  async restore(sessionId: string, cwd: string, snapshot: string): Promise<{ readonly undo: SnapshotResult; readonly changes: FileChanges }> {
    if (!SNAPSHOT_ID.test(snapshot)) throw new Error(WHY_GONE)
    const resolved = await this.#resolve(cwd)
    if (!resolved.ok) throw new Error(resolved.why)
    const { shadow } = resolved
    return this.#enqueue(shadow.gitDir, async () => {
      try {
        await this.#requireUsable(shadow, snapshot)
        const undo = await this.#snapshotLocked(shadow, sessionId)
        if (!undo.ok) throw new Error(undo.why)
        const changes = await this.#diff(shadow, snapshot, undo.snapshot)
        for (const change of changes) checkRelativePath(change.treePath)
        await this.#apply(shadow, snapshot, changes)
        return { undo, changes: summarize(changes) }
      } catch (error) {
        throw new Error(reason(error), { cause: error })
      }
    })
  }

  async forget(sessionId: string): Promise<void> {
    const key = sessionKey(sessionId)
    let entries: string[]
    try {
      entries = await readdir(this.#dir)
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return
      throw error
    }
    for (const entry of entries.filter((name) => name.endsWith('.git'))) {
      const gitDir = join(this.#dir, entry)
      await this.#enqueue(gitDir, async () => {
        await rm(join(gitDir, 'refs', 'mishu', key), { force: true })
        await this.#removeIndex(join(gitDir, `index-${key}`))
      })
    }
  }

  close(): void {
    this.#stopping.abort()
  }

  cleanup(request: CleanupRequest): Promise<CleanupReport> {
    this.#cleaning ??= this.#cleanupAll(request).finally(() => {
      this.#cleaning = undefined
    })
    return this.#cleaning
  }

  async #cleanupAll(request: CleanupRequest): Promise<CleanupReport> {
    const deadline = Date.now() + this.#cleanupBudgetMs
    const bytesBefore = await diskUse(this.#dir)
    const problems: string[] = []
    let names: string[]
    try {
      names = (await readdir(this.#dir)).filter((name) => name.endsWith('.git'))
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return { folders: 0, removedFolders: 0, keptSnapshots: 0, bytesBefore, bytesAfter: bytesBefore, stopped: false, problems }
      throw error
    }
    await this.#adoptRoots(names, request.folders)
    let removedFolders = 0
    let keptSnapshots = 0
    let stopped = false
    for (const name of names) {
      if (this.#stopping.signal.aborted || Date.now() > deadline || request.yieldIf?.() === true) {
        stopped = true
        break
      }
      const gitDir = join(this.#dir, name)
      try {
        const kept = await this.#enqueue(gitDir, () => this.#collect(gitDir, request))
        if (kept === undefined) removedFolders += 1
        else keptSnapshots += kept
      } catch (error) {
        problems.push(`${name}: ${reason(error)}`)
      }
    }
    return { folders: names.length, removedFolders, keptSnapshots, bytesBefore, bytesAfter: await diskUse(this.#dir), stopped, problems }
  }

  #recentSnapshots(): string[] {
    const cutoff = this.#clock() - RECENT_MS
    for (const [snapshot, at] of this.#recent) if (at < cutoff) this.#recent.delete(snapshot)
    return [...this.#recent.keys()]
  }

  async #adoptRoots(names: readonly string[], folders: readonly string[]): Promise<void> {
    const rootless = new Set<string>()
    for (const name of names) if ((await readRoot(join(this.#dir, name))) === undefined) rootless.add(join(this.#dir, name))
    if (rootless.size === 0) return
    for (const folder of new Set(folders)) {
      const resolved = await this.#resolve(folder)
      if (resolved.ok && rootless.has(resolved.shadow.gitDir)) {
        const { shadow } = resolved
        await this.#enqueue(shadow.gitDir, async () => {
          if (await exists(join(shadow.gitDir, READY_FILE))) await this.#adoptRoot(shadow)
        })
        rootless.delete(shadow.gitDir)
      }
    }
  }

  #gitIn(gitDir: string, args: readonly string[], options: GitOptions = {}): Promise<Buffer> {
    return this.#run([`--git-dir=${gitDir}`, ...args], { cwd: this.#dir, timeoutMs: this.#cleanupTimeoutMs, signal: this.#stopping.signal, ...options })
  }

  async #collect(gitDir: string, request: CleanupRequest): Promise<number | undefined> {
    const root = await readRoot(gitDir)
    const ready = await exists(join(gitDir, READY_FILE))
    const tooLarge = await exists(join(gitDir, TOO_LARGE_FILE))
    const keep = ready ? await this.#present(gitDir, [...request.snapshots, ...this.#recentSnapshots()]) : []
    if ((root !== undefined && (await folderGone(root))) || (keep.length === 0 && !tooLarge)) {
      await rm(gitDir, { recursive: true, force: true })
      return undefined
    }
    const keys = new Set([...request.sessions].map(sessionKey))
    const trees = await this.#settleIndexes(gitDir, keys)
    const tree = (await this.#gitIn(gitDir, ['mktree'], { input: trees.map(([name, id]) => `040000 tree ${id}\t${name}\n`).join('') })).toString('utf8').trim()
    const stamp = 'mishu <mishu@localhost> 0 +0000'
    const text = `tree ${tree}\n${keep.map((id) => `parent ${id}\n`).join('')}author ${stamp}\ncommitter ${stamp}\n\nmishu keep\n`
    const keepCommit = (await this.#gitIn(gitDir, ['hash-object', '-t', 'commit', '-w', '--stdin'], { input: text })).toString('utf8').trim()
    const keepSet = new Set(keep)
    const edits = [`update ${KEEP_REF} ${keepCommit}\n`]
    for (const line of (await this.#gitIn(gitDir, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/mishu'])).toString('utf8').split('\n')) {
      const [ref, id] = line.split(' ')
      if (ref === undefined || id === undefined) continue
      if (!keys.has(ref.slice('refs/mishu/'.length)) || !keepSet.has(id)) edits.push(`delete ${ref}\n`)
    }
    await this.#gitIn(gitDir, ['update-ref', '--stdin'], { input: edits.join('') })
    const shallow = join(gitDir, SHALLOW_FILE)
    await writeFile(`${shallow}.tmp`, keep.map((id) => `${id}\n`).join(''))
    await rename(`${shallow}.tmp`, shallow)
    await this.#gitIn(gitDir, ['repack', '-a', '-d', '-q'])
    await this.#gitIn(gitDir, ['prune', '--expire=now'])
    return keep.length
  }

  async #present(gitDir: string, ids: readonly string[]): Promise<string[]> {
    const wanted = [...new Set(ids.filter((id) => SNAPSHOT_ID.test(id)))]
    if (wanted.length === 0) return []
    const answer = (await this.#gitIn(gitDir, ['cat-file', '--batch-check=%(objecttype) %(objectname)'], { input: `${wanted.join('\n')}\n` })).toString('utf8')
    return answer.split('\n').flatMap((line) => (line.startsWith('commit ') ? [line.slice('commit '.length)] : []))
  }

  async #settleIndexes(gitDir: string, keys: ReadonlySet<string>): Promise<Array<readonly [string, string]>> {
    const trees: Array<readonly [string, string]> = []
    const names = (await readdir(gitDir)).filter((name) => name.startsWith('index-'))
    for (const name of names.filter((candidate) => TEMPORARY_INDEX.test(candidate) || candidate.endsWith('.lock'))) await rm(join(gitDir, name), { force: true })
    for (const name of names.filter((candidate) => !TEMPORARY_INDEX.test(candidate) && !candidate.endsWith('.lock'))) {
      const index = join(gitDir, name)
      if (!keys.has(name.slice('index-'.length))) {
        await rm(index, { force: true })
        continue
      }
      try {
        trees.push([name, (await this.#gitIn(gitDir, ['write-tree'], { env: { GIT_INDEX_FILE: index } })).toString('utf8').trim()])
      } catch (error) {
        if (!(error instanceof GitFailure)) throw error
        await rm(index, { force: true })
      }
    }
    return trees
  }

  #enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(key) ?? Promise.resolve()
    const result = previous.then(task)
    const tail = result.then(
      () => undefined,
      () => undefined,
    )
    this.#queues.set(key, tail)
    void tail.then(() => {
      if (this.#queues.get(key) === tail) this.#queues.delete(key)
    })
    return result
  }

  #childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {}
    for (const [name, value] of Object.entries(this.#env ?? process.env)) {
      if (!name.startsWith('GIT_')) env[name] = value
    }
    return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0', ...IDENTITY, ...extra }
  }

  #run(args: readonly string[], options: RunOptions): Promise<Buffer> {
    const fullArgs = [...GIT_CONFIG.flatMap((setting) => ['-c', setting]), '--literal-pathspecs', ...args]
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted === true) {
        reject(new GitTimeoutError(`git ${args[0] ?? ''} was stopped`))
        return
      }
      const child = spawn('git', fullArgs, {
        cwd: options.cwd,
        env: this.#childEnv(options.env),
        detached: true,
        stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      })
      const out: Buffer[] = []
      const err: Buffer[] = []
      let settled = false
      const finish = (action: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', abort)
        action()
      }
      const kill = (): void => {
        if (child.pid === undefined) return
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }
      const abort = (): void => {
        finish(() => {
          kill()
          reject(new GitTimeoutError(`git ${args[0] ?? ''} was stopped`))
        })
      }
      const timer = setTimeout(() => {
        finish(() => {
          kill()
          reject(new GitTimeoutError(`git ${args[0] ?? ''} timed out`))
        })
      }, options.timeoutMs ?? this.#timeoutMs)
      options.signal?.addEventListener('abort', abort, { once: true })
      child.stdout?.on('data', (chunk: Buffer) => out.push(chunk))
      child.stderr?.on('data', (chunk: Buffer) => err.push(chunk))
      child.on('error', (error) => {
        finish(() => {
          if (hasCode(error, 'ENOENT') || hasCode(error, 'EACCES')) {
            this.#gitMissing = true
            reject(new GitMissingError(WHY_MISSING_GIT))
          } else reject(error)
        })
      })
      child.on('close', (code) => {
        finish(() => {
          if (code === 0) resolve(Buffer.concat(out))
          else reject(new GitFailure(args, code, Buffer.concat(err).toString('utf8')))
        })
      })
      if (options.input !== undefined && child.stdin) {
        child.stdin.on('error', () => undefined)
        child.stdin.end(options.input)
      }
    })
  }

  #git(shadow: Shadow, args: readonly string[], options: { readonly env?: Record<string, string>; readonly input?: string } = {}): Promise<Buffer> {
    return this.#run([`--git-dir=${shadow.gitDir}`, `--work-tree=${shadow.root}`, ...args], { cwd: shadow.root, ...options })
  }

  #neverSet(): Promise<ReadonlySet<string>> {
    this.#never ??= Promise.all(this.#neverRoots.map((path) => realpath(path).catch(() => path))).then((paths) => new Set(paths))
    return this.#never
  }

  async #resolve(cwd: string): Promise<Resolved> {
    const cached = this.#resolved.get(cwd)
    if (cached !== undefined && Date.now() - cached.at < RESOLVE_TTL_MS) return cached.value
    const value = await this.#resolveNow(cwd)
    if (value.ok) this.#resolved.set(cwd, { value, at: Date.now() })
    return value
  }

  async #resolveNow(cwd: string): Promise<Resolved> {
    if (this.#gitMissing) return { ok: false, why: WHY_MISSING_GIT }
    let real: string
    try {
      real = await realpath(cwd)
      if (!(await stat(real)).isDirectory()) return { ok: false, why: 'the session folder is not a folder', refused: true }
    } catch {
      return { ok: false, why: 'the session folder does not exist', refused: true }
    }
    if ((await this.#neverSet()).has(real)) return { ok: false, why: `${real} is too broad to snapshot`, refused: true }
    let root = real
    try {
      const top = (await this.#run(['rev-parse', '--show-toplevel'], { cwd: real })).toString('utf8').trim()
      const realTop = await realpath(top)
      const rel = relative(realTop, real)
      if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) && !(await this.#ignoredByRepository(real))) root = realTop
    } catch (error) {
      if (error instanceof GitMissingError) return { ok: false, why: WHY_MISSING_GIT }
      if (error instanceof GitTimeoutError) return { ok: false, why: WHY_TOO_SLOW }
      if (!(error instanceof GitFailure)) return { ok: false, why: reason(error) }
    }
    return { ok: true, shadow: { gitDir: join(this.#dir, `${sha1(root)}.git`), root, cwd: real, rel: fromRoot(root, real) } }
  }

  async #ignoredByRepository(real: string): Promise<boolean> {
    if (real === (await this.#topOf(real))) return false
    try {
      await this.#run(['--no-literal-pathspecs', 'check-ignore', '-q', '--', real], { cwd: real })
      return true
    } catch (error) {
      if (error instanceof GitFailure && error.code === 1) return false
      throw error
    }
  }

  async #topOf(real: string): Promise<string> {
    return realpath((await this.#run(['rev-parse', '--show-toplevel'], { cwd: real })).toString('utf8').trim())
  }

  #pathspec(shadow: Shadow): string {
    return shadow.rel === '' ? '.' : shadow.rel
  }

  #indexOf(shadow: Shadow, key: string): string {
    return join(shadow.gitDir, `index-${key}`)
  }

  #temporaryIndex(shadow: Shadow): string {
    return join(shadow.gitDir, `index-tmp-${randomBytes(8).toString('hex')}`)
  }

  async #removeIndex(index: string): Promise<void> {
    await rm(index, { force: true })
    await rm(`${index}.lock`, { force: true })
  }

  async #ensureRepo(shadow: Shadow): Promise<void> {
    const ready = join(shadow.gitDir, READY_FILE)
    if (await exists(ready)) {
      await this.#adoptRoot(shadow)
      return
    }
    await mkdir(this.#dir, { recursive: true })
    await this.#run(['init', '--bare', '-q', '--template=', shadow.gitDir], { cwd: this.#dir })
    await this.#run([`--git-dir=${shadow.gitDir}`, 'config', 'core.bare', 'false'], { cwd: this.#dir })
    await mkdir(join(shadow.gitDir, 'info'), { recursive: true })
    await writeFile(join(shadow.gitDir, 'info', 'exclude'), SHADOW_EXCLUDE)
    await writeFile(join(shadow.gitDir, 'info', 'attributes'), SHADOW_ATTRIBUTES)
    await writeFile(join(shadow.gitDir, ROOT_FILE), shadow.root)
    await writeFile(ready, '')
  }

  async #adoptRoot(shadow: Shadow): Promise<void> {
    if ((await readRoot(shadow.gitDir)) === undefined) await writeFile(join(shadow.gitDir, ROOT_FILE), shadow.root)
  }

  async #requireUsable(shadow: Shadow, snapshot: string): Promise<void> {
    if (!(await exists(join(shadow.gitDir, READY_FILE)))) throw new Error(WHY_GONE)
    if (await exists(join(shadow.gitDir, TOO_LARGE_FILE))) throw new Error(WHY_TOO_LARGE)
    try {
      await this.#git(shadow, ['cat-file', '-e', `${snapshot}^{commit}`])
    } catch (error) {
      if (error instanceof GitFailure) throw new Error(WHY_GONE, { cause: error })
      throw error
    }
  }

  async #snapshotLocked(shadow: Shadow, sessionId: string): Promise<SnapshotResult> {
    try {
      await this.#ensureRepo(shadow)
      if (await exists(join(shadow.gitDir, TOO_LARGE_FILE))) return { ok: false, why: WHY_TOO_LARGE }
      const key = sessionKey(sessionId)
      const tree = await this.#captureTree(shadow, this.#indexOf(shadow, key))
      const ref = `refs/mishu/${key}`
      const parent = await readRef(join(shadow.gitDir, ref))
      const commit = (
        await this.#git(shadow, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', `mishu snapshot ${key}`])
      )
        .toString('utf8')
        .trim()
      await writeRef(join(shadow.gitDir, ref), commit)
      this.#recent.set(commit, this.#clock())
      return { ok: true, snapshot: commit }
    } catch (error) {
      return { ok: false, why: reason(error) }
    }
  }

  async #captureTree(shadow: Shadow, index: string): Promise<string> {
    const env = { GIT_INDEX_FILE: index }
    const pathspec = this.#pathspec(shadow)
    try {
      try {
        await this.#git(shadow, ['add', '-A', '--ignore-errors', '--', pathspec], { env })
      } catch (error) {
        if (!(error instanceof GitFailure && /unable to index|Permission denied|not a regular file|does not have a commit checked out/.test(error.stderr))) throw error
      }
      const [stagedList, ignoredList] = await Promise.all([
        this.#git(shadow, ['ls-files', '-z', '-s', '--', pathspec], { env }),
        this.#git(shadow, ['ls-files', '-z', '-c', '-i', '--exclude-standard', '--', pathspec], { env }),
      ])
      const staged = stagedList.toString('utf8')
      const gitlinks = staged
        .split('\0')
        .filter((record) => record.startsWith('160000 '))
        .map((record) => record.slice(record.indexOf('\t') + 1))
      const ignored = ignoredList
        .toString('utf8')
        .split('\0')
        .filter((path) => path !== '')
      const drop = [...gitlinks, ...ignored]
      if (drop.length > 0) {
        await this.#git(shadow, ['update-index', '--force-remove', '-z', '--stdin'], { env, input: `${drop.join('\0')}\0` })
      }
      return (await this.#git(shadow, ['write-tree'], { env })).toString('utf8').trim()
    } catch (error) {
      if (!(error instanceof GitTimeoutError)) throw error
      await writeFile(join(shadow.gitDir, TOO_LARGE_FILE), '')
      await this.#removeIndex(index)
      throw new TooSlowError(WHY_TOO_SLOW, { cause: error })
    }
  }

  async #diff(shadow: Shadow, from: string, to: string): Promise<Change[]> {
    const raw = (await this.#git(shadow, ['diff-tree', '-r', '--name-status', '--no-renames', '-z', from, to, '--', this.#pathspec(shadow)])).toString('utf8')
    const tokens = raw.split('\0')
    const prefix = shadow.rel === '' ? '' : `${shadow.rel}/`
    const changes: Change[] = []
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const status = tokens[i] ?? ''
      const treePath = tokens[i + 1] ?? ''
      if (status === '') continue
      const kind = status.startsWith('A') ? 'added' : status.startsWith('D') ? 'deleted' : 'modified'
      changes.push({ kind, treePath, path: treePath.startsWith(prefix) ? treePath.slice(prefix.length) : treePath })
    }
    return changes
  }

  async #apply(shadow: Shadow, snapshot: string, changes: readonly Change[]): Promise<void> {
    const inside = (path: string): string => {
      const full = join(shadow.cwd, path)
      const rel = relative(shadow.cwd, full)
      if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`refusing to restore the unsafe path ${JSON.stringify(path)}`)
      return full
    }
    const removed = changes.filter((change) => change.kind === 'added')
    const written = changes.filter((change) => change.kind !== 'added')
    for (const change of changes) inside(change.path)

    for (const change of removed) {
      try {
        await unlink(inside(change.path))
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error
      }
    }
    await this.#pruneEmptyParents(shadow.cwd, removed.map((change) => change.path))

    const checkedParents = new Set<string>()
    for (const change of written) await this.#clearWay(shadow.cwd, change.path, checkedParents)

    if (written.length === 0) return
    const index = this.#temporaryIndex(shadow)
    try {
      const env = { GIT_INDEX_FILE: index }
      await this.#git(shadow, ['read-tree', snapshot], { env })
      await this.#git(shadow, ['checkout-index', '-f', '-z', '--stdin'], { env, input: `${written.map((change) => change.treePath).join('\0')}\0` })
    } finally {
      await this.#removeIndex(index)
    }
  }

  async #clearWay(cwd: string, path: string, checked: Set<string>): Promise<void> {
    const parts = path.split('/')
    let current = cwd
    for (const part of parts.slice(0, -1)) {
      current = join(current, part)
      if (checked.has(current)) continue
      try {
        const info = await lstat(current)
        if (info.isSymbolicLink()) throw new Error(`refusing to write through the symbolic link ${JSON.stringify(relative(cwd, current))}`)
        if (!info.isDirectory()) return
      } catch (error) {
        if (hasCode(error, 'ENOENT')) return
        throw error
      }
      checked.add(current)
    }
    const leaf = join(cwd, path)
    try {
      if ((await lstat(leaf)).isDirectory()) await rmdir(leaf)
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return
      if (hasCode(error, 'ENOTEMPTY') || hasCode(error, 'EEXIST')) {
        throw new Error(`cannot restore ${path}: a folder with files that .gitignore ignores is in the way`, { cause: error })
      }
      throw error
    }
  }

  async #pruneEmptyParents(cwd: string, paths: readonly string[]): Promise<void> {
    const dirs = new Set<string>()
    for (const path of paths) {
      for (let dir = dirname(path); dir !== '.' && dir !== '/'; dir = dirname(dir)) dirs.add(dir)
    }
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
      try {
        await rmdir(join(cwd, dir))
      } catch (error) {
        if (!hasCode(error, 'ENOTEMPTY') && !hasCode(error, 'EEXIST') && !hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTDIR')) throw error
      }
    }
  }
}
