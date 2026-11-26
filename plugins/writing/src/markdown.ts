import { open, realpath, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import type { MarkdownDocument, MarkdownListResponse } from '@mishu/protocol'
import { ConfineError, confine } from './confine.ts'
import type { Confined } from './confine.ts'
import { walkFiles } from './walk.ts'

const MARKDOWN_NAME = /\.(?:md|markdown)$/i
const MAX_MARKDOWN_FILES = 300
const MAX_MARKDOWN_BYTES = 2 * 1024 * 1024
const MAX_MEDIA_BYTES = 25 * 1024 * 1024
const BINARY_SNIFF_BYTES = 8192

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
}

export const stampOf = (size: number, mtimeMs: number): string => `${String(size)}:${String(mtimeMs)}`

export async function listMarkdown(cwd: string): Promise<MarkdownListResponse> {
  const root = await realpath(cwd).catch(() => null)
  if (root === null) return { files: [], truncated: false }
  return walkFiles(root, { test: MARKDOWN_NAME, limit: MAX_MARKDOWN_FILES, honorGitignore: true })
}

export async function readMarkdown(cwd: string, requested: string, known: string | undefined): Promise<MarkdownDocument> {
  if (!MARKDOWN_NAME.test(requested)) throw new ConfineError('bad-request', 'only .md and .markdown files are previewed')
  const confined = await confine(cwd, requested)
  const info = await stat(confined.real)
  if (!info.isFile()) throw new ConfineError('bad-request', 'not a file')
  if (info.size > MAX_MARKDOWN_BYTES) throw new ConfineError('bad-request', 'that file is too large to preview')
  const head = { path: confined.relative, size: info.size, mtimeMs: info.mtimeMs }
  if (known === stampOf(info.size, info.mtimeMs)) return { ...head, text: null }
  const handle = await open(confined.real, 'r')
  try {
    const buffer = await handle.readFile()
    if (buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0)) throw new ConfineError('bad-request', 'that file is not text')
    return { ...head, text: buffer.toString('utf8').replace(/^\uFEFF/, '') }
  } finally {
    await handle.close()
  }
}

export interface OpenableMedia extends Confined {
  readonly size: number
  readonly mtimeMs: number
  readonly contentType: string
}

export async function openableMedia(cwd: string, requested: string): Promise<OpenableMedia> {
  const contentType = MEDIA_TYPES[extname(requested).toLowerCase()]
  if (contentType === undefined) throw new ConfineError('bad-request', 'only image files are served here')
  const confined = await confine(cwd, requested)
  const info = await stat(confined.real)
  if (!info.isFile()) throw new ConfineError('bad-request', 'not a file')
  if (info.size > MAX_MEDIA_BYTES) throw new ConfineError('bad-request', 'that image is too large to show')
  return { ...confined, size: info.size, mtimeMs: info.mtimeMs, contentType }
}
