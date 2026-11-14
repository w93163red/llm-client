import { lstat, mkdir, readdir, realpath, rm, stat, symlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { hasCode, realPathOf } from './fs-codes.ts'
import { SKILL_NAME } from './library.ts'
import { SkillReviewError } from './service.ts'

export function inside(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

export function expandHome(path: string): string {
  return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path
}

async function realSkillFolder(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new SkillReviewError('bad-request', `${path} is not an absolute path`)
  let real: string
  try {
    real = await realpath(path)
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) throw new SkillReviewError('not-found', `${path} does not exist`)
    throw error
  }
  if (!(await stat(real)).isDirectory()) throw new SkillReviewError('bad-request', `${real} is not a folder`)
  const marker = await stat(join(real, 'SKILL.md')).catch(() => null)
  if (marker === null || !marker.isFile()) throw new SkillReviewError('bad-request', `${real} has no SKILL.md, so it is not a skill folder`)
  return real
}

type Entry = { readonly kind: 'absent' } | { readonly kind: 'folder' } | { readonly kind: 'link'; readonly target: string | null }

async function entryAt(path: string): Promise<Entry> {
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return { kind: 'absent' }
    throw error
  }
  if (!info.isSymbolicLink()) return { kind: 'folder' }
  return { kind: 'link', target: await realPathOf(path) }
}

export async function adoptedFrom(library: string, name: string): Promise<string | null> {
  const entry = await entryAt(join(library, name))
  return entry.kind === 'link' ? entry.target : null
}

export interface Adopted {
  readonly name: string
  readonly path: string
}

export async function adoptedSkills(library: string): Promise<Adopted[]> {
  const found: Adopted[] = []
  for (const name of await readdir(library).catch(() => [])) {
    const path = await adoptedFrom(library, name)
    if (path !== null) found.push({ name, path })
  }
  return found
}

export async function adopt(library: string, input: string, name?: string): Promise<Adopted> {
  const real = await realSkillFolder(expandHome(input))
  const realLibrary = await realpath(library).catch(() => resolve(library))
  if (inside(realLibrary, real) || inside(real, realLibrary)) throw new SkillReviewError('bad-request', `${real} and the skill library ${library} contain each other`)
  const chosen = name ?? basename(real)
  if (!SKILL_NAME.test(chosen)) throw new SkillReviewError('bad-request', `${chosen} is not a skill name: use lowercase letters, digits and hyphens, starting with a letter, up to 64 characters`)
  const link = join(library, chosen)
  const entry = await entryAt(link)
  if (entry.kind === 'link' && entry.target === real) return { name: chosen, path: real }
  if (entry.kind !== 'absent') throw new SkillReviewError('bad-request', `${link} is already taken by a different skill`)
  await mkdir(dirname(link), { recursive: true })
  await symlink(real, link, 'dir')
  return { name: chosen, path: real }
}

export async function release(library: string, name: string): Promise<void> {
  const link = join(library, name)
  const entry = await entryAt(link)
  if (entry.kind === 'absent') throw new SkillReviewError('not-found', `no skill ${name}`)
  if (entry.kind === 'folder') throw new SkillReviewError('bad-request', `${name} lives in the library; it was not adopted from another folder`)
  await rm(link)
}
