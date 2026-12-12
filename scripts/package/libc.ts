import { existsSync, readFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

function libcOf(dir: string): readonly string[] {
  try {
    const { libc } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { libc?: unknown }
    return Array.isArray(libc) ? libc.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

// Plain names are the allowed set, as npm documents for the `libc` field. A `!name` entry, the blocklist syntax npm documents for `os` and `cpu`, is read the same way.
export function fitsGlibc(libc: readonly string[]): boolean {
  if (libc.includes('!glibc')) return false
  const allowed = libc.filter((entry) => !entry.startsWith('!'))
  return allowed.length === 0 || allowed.includes('glibc')
}

async function packageDirs(modules: string): Promise<string[]> {
  const dirs: string[] = []
  for (const entry of await readdir(modules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    if (entry.name.startsWith('@')) dirs.push(...(await readdir(join(modules, entry.name))).map((name) => join(modules, entry.name, name)))
    else dirs.push(join(modules, entry.name))
  }
  return dirs
}

// bun 1.4.2 has no --libc flag, and from a Mac it installs the glibc and the musl variant of an optional native package alike. The package's own `libc` field says which one it is, so the glibc build keeps only packages that list glibc or name no libc.
export async function dropNonGlibc(modules: string): Promise<string[]> {
  const dropped: string[] = []
  for (const dir of await packageDirs(modules)) {
    if (!fitsGlibc(libcOf(dir))) {
      await rm(dir, { recursive: true, force: true })
      dropped.push(dir.slice(modules.length + 1))
    } else if (existsSync(join(dir, 'node_modules'))) {
      dropped.push(...(await dropNonGlibc(join(dir, 'node_modules'))).map((name) => `${dir.slice(modules.length + 1)}/node_modules/${name}`))
    }
  }
  return dropped.sort()
}
