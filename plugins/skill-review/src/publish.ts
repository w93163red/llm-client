import { lstat, mkdir, readdir, readlink, rm, stat, symlink } from 'node:fs/promises'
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

type LinkState = 'linked' | 'missing' | 'occupied'

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

async function linkState(link: string, target: string): Promise<LinkState> {
  try {
    const info = await lstat(link)
    if (!info.isSymbolicLink()) return 'occupied'
    return resolve(dirname(link), await readlink(link)) === target ? 'linked' : 'occupied'
  } catch (error) {
    if (isMissing(error)) return 'missing'
    throw error
  }
}

async function entries(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => !name.startsWith('.'))
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

async function isSkillFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch (error) {
    if (isMissing(error) || (error instanceof Error && 'code' in error && error.code === 'ENOTDIR')) return false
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

async function readNames(library: string): Promise<{ names: string[] } | { failure: Failure }> {
  try {
    return { names: await skillNames(library) }
  } catch (error) {
    return { failure: { folder: library, error } }
  }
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
  readonly unreadable: Failure[]
  readonly failures: Failure[]
}

async function sweep(library: string, folders: readonly string[], work: (folder: string, names: readonly string[]) => Promise<Occupied[]>): Promise<Sweep> {
  const read = await readNames(library)
  if ('failure' in read) return { occupied: [], unreadable: [read.failure], failures: [] }
  const occupied: Occupied[] = []
  const failures: Failure[] = []
  for (const folder of targets(library, folders)) {
    try {
      occupied.push(...(await work(folder, read.names)))
    } catch (error) {
      failures.push({ folder, error })
    }
  }
  return { occupied, unreadable: [], failures }
}

export async function occupiedFolders(library: string, folders: readonly string[]): Promise<Occupancy> {
  const { occupied, unreadable, failures } = await sweep(library, folders, (folder, names) => occupiedIn(library, folder, names))
  return { occupied, unreadable: [...unreadable, ...failures] }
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
    if ((await linkState(link, join(library, name))) === 'linked') await rm(link)
  }
  return occupied
}

export async function publish(library: string, folders: readonly string[]): Promise<Publication> {
  const { occupied, unreadable, failures } = await sweep(library, folders, (folder, names) => linkInto(library, folder, names))
  return { occupied, unreadable, unwritable: failures }
}
