import { lstat, mkdir, readdir, readlink, rm, stat, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

export type Occupied = { readonly folder: string; readonly skill: string }

export interface Publication {
  readonly occupied: readonly Occupied[]
  readonly unwritable: readonly { readonly folder: string; readonly message: string }[]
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

async function occupiedIn(library: string, folder: string, names: readonly string[]): Promise<Occupied[]> {
  const occupied: Occupied[] = []
  for (const skill of names) {
    if ((await linkState(join(folder, skill), join(library, skill))) === 'occupied') occupied.push({ folder, skill })
  }
  return occupied
}

export async function occupiedFolders(library: string, folders: readonly string[]): Promise<Occupied[]> {
  const names = await skillNames(library)
  const occupied: Occupied[] = []
  for (const folder of folders) {
    if (folder !== library) occupied.push(...(await occupiedIn(library, folder, names).catch(() => [])))
  }
  return occupied
}

async function publishTo(library: string, folder: string, names: readonly string[]): Promise<Occupied[]> {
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
    const info = await lstat(link)
    if (info.isSymbolicLink() && resolve(folder, await readlink(link)) === join(library, name)) await rm(link)
  }
  return occupied
}

// A real folder or a link to somewhere else under the same name is the user's own skill: it stays.
export async function publish(library: string, folders: readonly string[]): Promise<Publication> {
  const names = await skillNames(library)
  const occupied: Occupied[] = []
  const unwritable: { folder: string; message: string }[] = []
  for (const folder of new Set(folders)) {
    if (folder === library) continue
    try {
      occupied.push(...(await publishTo(library, folder, names)))
    } catch (error) {
      unwritable.push({ folder, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return { occupied, unwritable }
}
