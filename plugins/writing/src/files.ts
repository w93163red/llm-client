import { open, opendir, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { PdfFile, SourcePeek } from '@mishu/protocol'
import { ConfineError, confine } from './confine.ts'
import type { Confined } from './confine.ts'

const SKIPPED_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', '__pycache__'])
const MAX_DEPTH = 6
const MAX_ENTRIES = 20_000
const MAX_PDFS = 300
const MAX_PDF_BYTES = 512 * 1024 * 1024
const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const PEEK_CONTEXT = 8

export async function listPdfs(cwd: string): Promise<{ readonly files: PdfFile[]; readonly truncated: boolean }> {
  const root = await realpath(cwd).catch(() => null)
  if (root === null) return { files: [], truncated: false }
  const files: PdfFile[] = []
  let entries = 0
  let truncated = false
  const visit = async (dir: string, depth: number): Promise<void> => {
    let handle
    try {
      handle = await opendir(dir)
    } catch {
      return
    }
    const subdirs: string[] = []
    for await (const entry of handle) {
      if (++entries > MAX_ENTRIES) {
        truncated = true
        break
      }
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && depth < MAX_DEPTH) subdirs.push(join(dir, entry.name))
      } else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
        const info = await stat(join(dir, entry.name)).catch(() => null)
        if (info !== null) files.push({ path: relative(root, join(dir, entry.name)).split(sep).join('/'), size: info.size, mtimeMs: info.mtimeMs })
      }
    }
    for (const sub of subdirs) await visit(sub, depth + 1)
  }
  await visit(root, 0)
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path))
  if (files.length > MAX_PDFS) truncated = true
  return { files: files.slice(0, MAX_PDFS), truncated }
}

export async function openablePdf(cwd: string, requested: string): Promise<Confined & { readonly size: number; readonly mtimeMs: number }> {
  if (!/\.pdf$/i.test(requested)) throw new ConfineError('bad-request', 'only .pdf files are served')
  const confined = await confine(cwd, requested)
  const info = await stat(confined.real)
  if (!info.isFile()) throw new ConfineError('bad-request', 'not a file')
  if (info.size > MAX_PDF_BYTES) throw new ConfineError('bad-request', 'that PDF is too large to preview')
  return { ...confined, size: info.size, mtimeMs: info.mtimeMs }
}

export async function peekSource(cwd: string, requested: string, line: number): Promise<SourcePeek> {
  const confined = await confine(cwd, requested)
  const info = await stat(confined.real)
  if (!info.isFile()) throw new ConfineError('bad-request', 'not a file')
  if (info.size > MAX_SOURCE_BYTES) throw new ConfineError('bad-request', 'that file is too large to show')
  const handle = await open(confined.real, 'r')
  let text: string
  try {
    const buffer = await handle.readFile()
    if (buffer.subarray(0, 8192).includes(0)) throw new ConfineError('bad-request', 'that file is not text')
    text = buffer.toString('utf8')
  } finally {
    await handle.close()
  }
  const all = text.split(/\r?\n/)
  const first = Math.max(1, line - PEEK_CONTEXT)
  return { path: confined.relative, line, first, lines: all.slice(first - 1, line + PEEK_CONTEXT) }
}
