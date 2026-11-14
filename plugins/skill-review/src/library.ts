import type { Stats } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { readJson, writeJson } from './settings.ts'

const NAME = /^[a-z][a-z0-9-]{0,63}$/
const MAX_TRACKED_BYTES = 1_000_000

export type Snapshot = ReadonlyMap<string, string>

async function fileInfo(path: string, followLink: boolean): Promise<Stats | null> {
  try {
    const info = await lstat(path)
    if (!info.isSymbolicLink()) return info
    return followLink ? await stat(path) : null
  } catch {
    return null
  }
}

// Only a library entry may be a link (an adopted folder). A link deeper down could point back up and loop.
export async function snapshot(root: string): Promise<Snapshot> {
  const files = new Map<string, string>()
  async function walk(dir: string, isRoot: boolean): Promise<void> {
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (name.startsWith('.')) continue
      const path = join(dir, name)
      const info = await fileInfo(path, isRoot)
      if (info === null) continue
      if (info.isDirectory()) await walk(path, false)
      else if (info.isFile() && info.size <= MAX_TRACKED_BYTES) files.set(relative(root, path).split(sep).join('/'), await readFile(path, 'utf8'))
    }
  }
  await walk(root, true)
  return files
}

export const skillOf = (file: string): string => file.split('/')[0] ?? ''

export const bodyOf = (content: string): string => content.replace(/^---\n[\s\S]*?\n---\n?/, '')

export const Provenance = z.object({
  createdBy: z.enum(['agent', 'user']),
  autoUpdate: z.boolean(),
  lastChange: z.object({ at: z.string(), summary: z.string(), session: z.string() }).optional(),
})
export type Provenance = z.infer<typeof Provenance>

const Registry = z.record(z.string(), Provenance)
export type Registry = z.infer<typeof Registry>

export async function loadRegistry(path: string): Promise<Registry> {
  const parsed = Registry.safeParse(await readJson(path))
  return parsed.success ? parsed.data : {}
}

const UserEntry = z.object({ created_by: z.enum(['agent', 'user']), auto_update: z.boolean().optional() })

// The user's own registry (a Claude Code hook writes it) keeps snake_case keys. A broken entry is skipped, not fatal.
export async function loadUserRegistry(path: string | null): Promise<Registry> {
  if (path === null) return {}
  const raw = await readJson(path)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const registry: Registry = {}
  for (const [name, value] of Object.entries(raw)) {
    const entry = UserEntry.safeParse(value)
    if (entry.success) registry[name] = { createdBy: entry.data.created_by, autoUpdate: entry.data.auto_update ?? false }
  }
  return registry
}

export function mergeRegistries(own: Registry, user: Registry): Registry {
  const merged: Registry = { ...own }
  for (const [name, entry] of Object.entries(user)) merged[name] = { ...own[name], ...entry }
  return merged
}

export const saveRegistry = (path: string, registry: Registry): Promise<void> => writeJson(path, Object.fromEntries(Object.entries(registry).sort(([a], [b]) => a.localeCompare(b))))

export interface Limits {
  readonly bodyLimit: number
  readonly refsLimit: number
}

export type Reverted = { readonly skill: string; readonly why: 'user-owned' | 'size' | 'name' }

export interface Judgement {
  readonly created: string[]
  readonly patched: { readonly skill: string; readonly added: number; readonly removed: number }[]
  readonly reverted: Reverted[]
}

function lineCount(text: string | undefined): number {
  return text === undefined || text === '' ? 0 : text.split('\n').length
}

function overBudget(file: string, before: string | undefined, after: string, limits: Limits): boolean {
  const isBody = file.endsWith('/SKILL.md') && file.split('/').length === 2
  const isRef = file.split('/')[1] === 'references'
  if (!isBody && !isRef) return false
  const measure = (text: string): number => (isBody ? bodyOf(text).length : text.length)
  const size = measure(after)
  if (size <= (isBody ? limits.bodyLimit : limits.refsLimit)) return false
  return before === undefined || size >= measure(before)
}

async function restore(root: string, file: string, before: string | undefined): Promise<void> {
  const path = join(root, file)
  if (before === undefined) await rm(path, { force: true })
  else {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, before)
  }
}

export type KeepRejected = (file: string, content: string) => Promise<void>

export async function judge(root: string, before: Snapshot, after: Snapshot, registry: Registry, limits: Limits, keep: KeepRejected): Promise<Judgement> {
  const changed = new Map<string, string[]>()
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(file) === after.get(file)) continue
    const skill = skillOf(file)
    changed.set(skill, [...(changed.get(skill) ?? []), file])
  }
  const existed = new Set([...before.keys()].map(skillOf))
  const created: string[] = []
  const patched: Judgement['patched'] = []
  const reverted: Reverted[] = []
  for (const [skill, files] of changed) {
    const isNew = !existed.has(skill)
    const entry = registry[skill]
    const revertAll = async (why: Reverted['why']): Promise<void> => {
      for (const file of files) {
        const rejected = after.get(file)
        if (rejected !== undefined) await keep(file, rejected)
        await restore(root, file, before.get(file))
      }
      reverted.push({ skill, why })
    }
    if (!NAME.test(skill)) {
      await revertAll('name')
      continue
    }
    if (!isNew && (entry === undefined || (entry.createdBy === 'user' && !entry.autoUpdate))) {
      await revertAll('user-owned')
      continue
    }
    const kept: string[] = []
    let sizeRejected = false
    for (const file of files) {
      const next = after.get(file)
      if (next !== undefined && overBudget(file, before.get(file), next, limits)) {
        await keep(file, next)
        await restore(root, file, before.get(file))
        sizeRejected = true
      } else kept.push(file)
    }
    if (sizeRejected) reverted.push({ skill, why: 'size' })
    if (kept.length === 0) continue
    if (isNew) created.push(skill)
    else {
      patched.push({
        skill,
        added: kept.reduce((n, f) => n + Math.max(0, lineCount(after.get(f)) - lineCount(before.get(f))), 0),
        removed: kept.reduce((n, f) => n + Math.max(0, lineCount(before.get(f)) - lineCount(after.get(f))), 0),
      })
    }
  }
  return { created, patched, reverted }
}
