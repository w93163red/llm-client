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

export async function skillNames(library: string): Promise<string[]> {
  const names: string[] = []
  for (const name of await entries(library)) {
    const info = await stat(join(library, name, 'SKILL.md')).catch(() => null)
    if (info?.isFile()) names.push(name)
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

export async function occupiedFolders(library: string, folders: readonly string[]): Promise<Occupancy> {
  const read = await readNames(library)
  if ('failure' in read) return { occupied: [], unreadable: [read.failure] }
  const occupied: Occupied[] = []
  const unreadable: Failure[] = []
  for (const folder of targets(library, folders)) {
    try {
      occupied.push(...(await occupiedIn(library, folder, read.names)))
    } catch (error) {
      unreadable.push({ folder, error })
    }
  }
  return { occupied, unreadable }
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
  const read = await readNames(library)
  if ('failure' in read) return { occupied: [], unreadable: [read.failure], unwritable: [] }
  const occupied: Occupied[] = []
  const unwritable: Failure[] = []
  for (const folder of targets(library, folders)) {
    try {
      occupied.push(...(await linkInto(library, folder, read.names)))
    } catch (error) {
      unwritable.push({ folder, error })
    }
  }
  return { occupied, unreadable: [], unwritable }
}
