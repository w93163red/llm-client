import { realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { PaperError } from './service.ts'

export const MAX_FILE_BYTES = 16 * 1024 * 1024

export interface RunFile {
  readonly real: string
  readonly name: string
  readonly size: number
  readonly contentType: string
}

const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}

export async function openRunFile(dir: string, requested: string): Promise<RunFile> {
  if (requested === '' || requested.includes('\0')) throw new PaperError('bad-request', 'a path is required')
  let root: string
  try {
    root = await realpath(dir)
  } catch {
    throw new PaperError('not-found', 'the run folder is gone')
  }
  const real = await realpath(isAbsolute(requested) ? resolve(requested) : resolve(root, requested)).catch(() => undefined)
  if (real === undefined) throw new PaperError('not-found', 'no such file in the run folder')
  if (!inside(root, real)) throw new PaperError('forbidden', 'that path is outside the run folder')
  const found = await stat(real)
  if (!found.isFile()) throw new PaperError('bad-request', 'that path is not a file')
  if (found.size > MAX_FILE_BYTES) throw new PaperError('bad-request', `that file is larger than ${String(MAX_FILE_BYTES)} bytes`)
  return { real, name: basename(real), size: found.size, contentType: extname(real).toLowerCase() === '.pdf' ? 'application/pdf' : 'text/plain; charset=utf-8' }
}
