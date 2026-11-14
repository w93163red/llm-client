import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export class ConfineError extends Error {
  readonly code: 'forbidden' | 'not-found' | 'bad-request'

  constructor(code: ConfineError['code'], message: string) {
    super(message)
    this.name = 'ConfineError'
    this.code = code
  }
}

export interface Confined {
  readonly root: string
  readonly real: string
  readonly relative: string
}

function isInside(root: string, target: string): boolean {
  const path = relative(root, target)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

async function realOrAncestor(path: string): Promise<{ readonly real: string; readonly missing: boolean }> {
  let probe = path
  let missing = false
  for (;;) {
    try {
      const real = await realpath(probe)
      return { real: missing ? join(real, relative(probe, path)) : real, missing }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new ConfineError('forbidden', 'that path cannot be resolved')
      const parent = dirname(probe)
      if (parent === probe) throw new ConfineError('not-found', 'no such file')
      probe = parent
      missing = true
    }
  }
}

export async function confine(cwd: string, requested: string): Promise<Confined> {
  if (requested === '' || requested.includes('\0')) throw new ConfineError('bad-request', 'a path is required')
  let root: string
  try {
    root = await realpath(cwd)
  } catch {
    throw new ConfineError('not-found', 'the session folder is gone')
  }
  const wanted = isAbsolute(requested) ? resolve(requested) : resolve(root, requested)
  const resolved = await realOrAncestor(wanted)
  if (!isInside(root, resolved.real)) throw new ConfineError('forbidden', 'that path is outside the session folder')
  if (resolved.missing) throw new ConfineError('not-found', 'no such file')
  return { root, real: resolved.real, relative: relative(root, resolved.real).split(sep).join('/') }
}
