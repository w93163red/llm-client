import { execFile } from 'node:child_process'
import type { IncomingMessage } from 'node:http'
import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { resolveMention } from '@mishu/acp-runtime'
import { FILE_LIST_LIMIT } from '@mishu/protocol'
import type { FileListResponse } from '@mishu/protocol'
import { HttpError, sendJson } from './http.ts'
import type { Router } from './router.ts'

const exec = promisify(execFile)

export interface FileIndexLimits {
  readonly ttlMs: number
  readonly cachedFolders: number
  readonly gitEntries: number
  readonly walkEntries: number
  readonly walkDepth: number
  readonly gitTimeoutMs: number
  readonly gitMaxBuffer: number
}

export const FILE_INDEX: FileIndexLimits = { ttlMs: 3000, cachedFolders: 8, gitEntries: 100_000, walkEntries: 20_000, walkDepth: 8, gitTimeoutMs: 10_000, gitMaxBuffer: 64 * 1024 * 1024 }

const REPOSITORY_VARIABLES = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES']
const WALK_SKIPS = new Set(['node_modules'])
const WORD_START = /[/._\-\s]/

export interface FileIndexEntry {
  readonly paths: readonly string[]
  readonly capped: boolean
}

function gitEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !REPOSITORY_VARIABLES.includes(name)))
}

function isInside(path: string): boolean {
  return path !== '' && !isAbsolute(path) && !path.includes('\0') && !path.split('/').includes('..')
}

async function listWithGit(cwd: string, env: NodeJS.ProcessEnv, limits: FileIndexLimits): Promise<FileIndexEntry | undefined> {
  try {
    const { stdout } = await exec('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd,
      env: gitEnvironment(env),
      timeout: limits.gitTimeoutMs,
      maxBuffer: limits.gitMaxBuffer,
      encoding: 'utf8',
    })
    const paths = [...new Set(stdout.split('\0').filter(isInside))]
    return { paths: paths.slice(0, limits.gitEntries), capped: paths.length > limits.gitEntries }
  } catch {
    return undefined
  }
}

async function walkFolder(cwd: string, limits: FileIndexLimits): Promise<FileIndexEntry> {
  const paths: string[] = []
  let level: string[] = ['']
  let tooDeep = false
  for (let depth = 0; level.length > 0; depth += 1) {
    const next: string[] = []
    for (const folder of level) {
      let entries
      try {
        entries = await readdir(join(cwd, folder), { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        const relative = folder === '' ? entry.name : `${folder}/${entry.name}`
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.') || WALK_SKIPS.has(entry.name)) continue
          if (depth < limits.walkDepth) next.push(relative)
          else tooDeep = true
        } else {
          paths.push(relative)
          if (paths.length >= limits.walkEntries) return { paths, capped: true }
        }
      }
    }
    level = next
  }
  return { paths, capped: tooDeep }
}

interface Scored {
  readonly path: string
  readonly score: number
}

function matchedIndexes(text: string, query: string, from: number): number[] | undefined {
  const found: number[] = []
  let at = from
  for (const char of query) {
    at = text.indexOf(char, at)
    if (at < 0) return undefined
    found.push(at)
    at += 1
  }
  return found
}

function scorePath(path: string, query: string): number | undefined {
  const lower = path.toLowerCase()
  const baseStart = lower.lastIndexOf('/') + 1
  const inBasename = matchedIndexes(lower, query, baseStart)
  const indexes = inBasename ?? matchedIndexes(lower, query, 0)
  if (indexes === undefined) return undefined
  let score = inBasename ? 1000 : 0
  let previous = -2
  for (const index of indexes) {
    score += 1
    if (index === previous + 1) score += 5
    const before = path[index - 1]
    const here = path[index] ?? ''
    if (index === 0 || (before !== undefined && (WORD_START.test(before) || (before === before.toLowerCase() && here !== here.toLowerCase())))) score += 8
    if (index >= baseStart) score += 2
    previous = index
  }
  const basename = lower.slice(baseStart)
  if (basename === query) score += 200
  else if (basename.startsWith(query)) score += 60
  return score
}

const depthOf = (path: string): number => path.split('/').length

export function rankFiles(paths: readonly string[], query: string): string[] {
  const needle = query.replace(/\s+/g, '').toLowerCase()
  if (needle === '') return [...paths].sort((a, b) => depthOf(a) - depthOf(b) || a.length - b.length || a.localeCompare(b))
  const scored: Scored[] = []
  for (const path of paths) {
    const score = scorePath(path, needle)
    if (score !== undefined) scored.push({ path, score })
  }
  return scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path)).map(({ path }) => path)
}

export interface FileIndexOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly now?: () => number
  readonly limits?: FileIndexLimits
}

export class FileIndex {
  readonly #env: NodeJS.ProcessEnv
  readonly #now: () => number
  readonly #limits: FileIndexLimits
  readonly #cache = new Map<string, { readonly at: number; readonly entry: Promise<FileIndexEntry> }>()

  constructor({ env = process.env, now = Date.now, limits = FILE_INDEX }: FileIndexOptions = {}) {
    this.#env = env
    this.#now = now
    this.#limits = limits
  }

  async search(cwd: string, query: string, limit: number): Promise<FileListResponse> {
    const { paths, capped } = await this.#entries(cwd)
    const ranked = rankFiles(paths, query)
    const files: string[] = []
    let moreMatches = false
    for (const path of ranked) {
      if (!mentionable(cwd, path)) continue
      if (files.length === limit) {
        moreMatches = true
        break
      }
      files.push(path)
    }
    return { files, truncated: capped || moreMatches }
  }

  #entries(cwd: string): Promise<FileIndexEntry> {
    const cached = this.#cache.get(cwd)
    if (cached && this.#now() - cached.at < this.#limits.ttlMs) return cached.entry
    const entry = listWithGit(cwd, this.#env, this.#limits).then((listed) => listed ?? walkFolder(cwd, this.#limits))
    this.#cache.delete(cwd)
    this.#cache.set(cwd, { at: this.#now(), entry })
    for (const oldest of [...this.#cache.keys()].slice(0, Math.max(0, this.#cache.size - this.#limits.cachedFolders))) this.#cache.delete(oldest)
    return entry
  }
}

function mentionable(cwd: string, path: string): boolean {
  try {
    resolveMention(cwd, path)
    return true
  } catch {
    return false
  }
}

export async function requireFolder(requested: string | null): Promise<string> {
  if (requested === null || !isAbsolute(requested) || requested.includes('\0')) throw new HttpError('bad-request', 'cwd must be an absolute path')
  const cwd = resolve(requested)
  try {
    if ((await stat(cwd)).isDirectory()) return cwd
  } catch {
    throw new HttpError('not-found', `${cwd} is not a folder`)
  }
  throw new HttpError('not-found', `${cwd} is not a folder`)
}

function requestedLimit(raw: string | null): number {
  if (raw === null) return FILE_LIST_LIMIT.default
  const limit = Number(raw)
  if (!Number.isInteger(limit) || limit < 1) throw new HttpError('bad-request', 'limit must be a whole number of at least 1')
  return Math.min(limit, FILE_LIST_LIMIT.max)
}

export function registerFileRoutes(router: Router, index: FileIndex, mayList: (req: IncomingMessage) => boolean): void {
  router.add('GET', '/api/files', async ({ req, url }, res) => {
    if (!mayList(req)) throw new HttpError('forbidden', 'files are only listed for requests that come from this machine or sign in first')
    const cwd = await requireFolder(url.searchParams.get('cwd'))
    sendJson(res, 200, await index.search(cwd, url.searchParams.get('q') ?? '', requestedLimit(url.searchParams.get('limit'))))
  })
}
