import { opendir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { isIgnored, parseGitignore } from './gitignore.ts'
import type { IgnoreLayer } from './gitignore.ts'

export const SKIPPED_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', '__pycache__'])
const MAX_DEPTH = 6
const MAX_ENTRIES = 20_000
const MAX_GITIGNORE_BYTES = 256 * 1024

export interface FoundFile {
  readonly path: string
  readonly size: number
  readonly mtimeMs: number
}

export interface WalkOptions {
  readonly test: RegExp
  readonly limit: number
  readonly honorGitignore: boolean
}

async function layerOf(dir: string, base: string): Promise<IgnoreLayer | null> {
  const file = join(dir, '.gitignore')
  const info = await stat(file).catch(() => null)
  if (info === null || !info.isFile() || info.size > MAX_GITIGNORE_BYTES) return null
  const rules = parseGitignore(await readFile(file, 'utf8').catch(() => ''))
  return rules.length === 0 ? null : { rules, base }
}

export async function walkFiles(root: string, { test, limit, honorGitignore }: WalkOptions): Promise<{ readonly files: FoundFile[]; readonly truncated: boolean }> {
  const files: FoundFile[] = []
  let entries = 0
  let truncated = false
  const visit = async (dir: string, depth: number, parents: readonly IgnoreLayer[]): Promise<void> => {
    let handle
    try {
      handle = await opendir(dir)
    } catch {
      return
    }
    const base = relative(root, dir).split(sep).join('/')
    const own = honorGitignore ? await layerOf(dir, base) : null
    const layers = own === null ? parents : [...parents, own]
    const subdirs: string[] = []
    for await (const entry of handle) {
      if (++entries > MAX_ENTRIES) {
        truncated = true
        break
      }
      const path = base === '' ? entry.name : `${base}/${entry.name}`
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && depth < MAX_DEPTH && !isIgnored(layers, path, true)) subdirs.push(join(dir, entry.name))
      } else if (entry.isFile() && test.test(entry.name) && !isIgnored(layers, path, false)) {
        const info = await stat(join(dir, entry.name)).catch(() => null)
        if (info !== null) files.push({ path, size: info.size, mtimeMs: info.mtimeMs })
      }
    }
    for (const sub of subdirs) await visit(sub, depth + 1, layers)
  }
  await visit(root, 0, [])
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path))
  if (files.length > limit) truncated = true
  return { files: files.slice(0, limit), truncated }
}
