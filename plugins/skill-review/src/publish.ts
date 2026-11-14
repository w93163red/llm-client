import { lstat, mkdir, readdir, readlink, realpath, rm, stat, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

export type Occupied = { readonly folder: string; readonly skill: string }

export interface Failure {
  readonly folder: string
  readonly error: unknown
}

export interface Occupancy {
  readonly occupied: readonly Occupied[]
  readonly unreadable: readonly Failure[]
}

export interface Publication extends Occupancy {
  readonly unwritable: readonly Failure[]
}

type LinkState = 'ours' | 'same-folder' | 'missing' | 'occupied'

const hasCode = (error: unknown, ...codes: readonly string[]): boolean => error instanceof Error && 'code' in error && typeof error.code === 'string' && codes.includes(error.code)

async function realPathOf(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR', 'ELOOP')) return null
    throw error
  }
}

async function linkState(link: string, target: string): Promise<LinkState> {
  try {
    const info = await lstat(link)
    if (info.isSymbolicLink() && resolve(dirname(link), await readlink(link)) === target) return 'ours'
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return 'missing'
    throw error
  }
  const [there, wanted] = await Promise.all([realPathOf(link), realPathOf(target)])
  return there !== null && there === wanted ? 'same-folder' : 'occupied'
}

async function entries(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => !name.startsWith('.'))
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return []
    throw error
  }
}

async function isSkillFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return false
    throw error
  }
}

export async function skillNames(library: string): Promise<string[]> {
  const names: string[] = []
  for (const name of await entries(library)) {
    if (await isSkillFile(join(library, name, 'SKILL.md'))) names.push(name)
  }
  return names.sort()
}

async function occupiedIn(library: string, folder: string, names: readonly string[]): Promise<Occupied[]> {
  const occupied: Occupied[] = []
  for (const skill of names) {
    if ((await linkState(join(folder, skill), join(library, skill))) === 'occupied') occupied.push({ folder, skill })
  }
  return occupied
}

const targets = (library: string, folders: readonly string[]): string[] => [...new Set(folders)].filter((folder) => folder !== library)

interface Sweep {
  readonly occupied: Occupied[]
  readonly failures: Failure[]
}

async function sweep(library: string, folders: readonly string[], work: (folder: string, names: readonly string[]) => Promise<Occupied[]>): Promise<Sweep> {
  let names: string[]
  try {
    names = await skillNames(library)
  } catch (error) {
    return { occupied: [], failures: [{ folder: library, error }] }
  }
  const occupied: Occupied[] = []
  const failures: Failure[] = []
  for (const folder of targets(library, folders)) {
    try {
      occupied.push(...(await work(folder, names)))
    } catch (error) {
      failures.push({ folder, error })
    }
  }
  return { occupied, failures }
}

export async function occupiedFolders(library: string, folders: readonly string[]): Promise<Occupancy> {
  const { occupied, failures } = await sweep(library, folders, (folder, names) => occupiedIn(library, folder, names))
  return { occupied, unreadable: failures }
}

async function linkInto(library: string, folder: string, names: readonly string[]): Promise<Occupied[]> {
  const occupied: Occupied[] = []
  for (const skill of names) {
    const link = join(folder, skill)
    const state = await linkState(link, join(library, skill))
    if (state === 'occupied') occupied.push({ folder, skill })
    else if (state === 'missing') {
      await mkdir(folder, { recursive: true })
      await symlink(join(library, skill), link, 'dir')
    }
  }
  for (const name of await entries(folder)) {
    if (names.includes(name)) continue
    const link = join(folder, name)
    if ((await linkState(link, join(library, name))) === 'ours') await rm(link)
  }
  return occupied
}

export async function publish(library: string, folders: readonly string[]): Promise<Publication> {
  const { occupied, failures } = await sweep(library, folders, (folder, names) => linkInto(library, folder, names))
  return { occupied, unreadable: failures.filter((f) => f.folder === library), unwritable: failures.filter((f) => f.folder !== library) }
}
