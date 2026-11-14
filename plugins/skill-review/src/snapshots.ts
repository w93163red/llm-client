import { cp, lstat, mkdir, readdir, rm } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { z } from 'zod'
import { hasCode } from './fs-codes.ts'
import { SKILL_NAME } from './library.ts'
import { readJson, writeJson } from './settings.ts'
import { SkillReviewError } from './service.ts'
import type { SkillSnapshot } from './service.ts'

const ID = /^\d{8}T\d{9}Z(-\d+)?$/
const KEPT_PER_SKILL = 20
const COPY_DIR = 'skill'

const Meta = z.object({
  at: z.iso.datetime(),
  session: z.string().nullable(),
  reason: z.enum(['review', 'before-restore']),
  files: z.number().int().nonnegative(),
})

type Kind = 'file' | 'dir' | 'link'

async function entriesOf(root: string): Promise<Map<string, Kind>> {
  const found = new Map<string, Kind>()
  async function walk(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
      const path = join(dir, name)
      const info = await lstat(path)
      const rel = relative(root, path).split(sep).join('/')
      if (info.isSymbolicLink()) found.set(rel, 'link')
      else if (info.isDirectory()) {
        found.set(rel, 'dir')
        await walk(path)
      } else found.set(rel, 'file')
    }
  }
  await walk(root)
  return found
}

function stamp(at: Date): string {
  return at.toISOString().replace(/[-:.]/g, '')
}

export interface TakeOptions {
  readonly session: string | null
  readonly reason: SkillSnapshot['reason']
}

export class SkillSnapshots {
  readonly #root: string
  readonly #clock: () => number

  constructor(root: string, clock: () => number = Date.now) {
    this.#root = root
    this.#clock = clock
  }

  #folder(skill: string, id: string): string {
    if (!SKILL_NAME.test(skill)) throw new SkillReviewError('bad-request', `${skill} is not a skill name`)
    if (!ID.test(id)) throw new SkillReviewError('bad-request', `${id} is not a snapshot id`)
    return join(this.#root, skill, id)
  }

  async take(skill: string, source: string, options: TakeOptions): Promise<SkillSnapshot> {
    const snapshot = await this.#write(skill, source, options)
    await this.#prune(skill)
    return snapshot
  }

  async #write(skill: string, source: string, { session, reason }: TakeOptions): Promise<SkillSnapshot> {
    const now = new Date(this.#clock())
    const base = stamp(now)
    let id = base
    for (let n = 2; await lstat(this.#folder(skill, id)).then(() => true, () => false); n++) id = `${base}-${String(n)}`
    const folder = this.#folder(skill, id)
    await mkdir(folder, { recursive: true })
    await cp(source, join(folder, COPY_DIR), { recursive: true, verbatimSymlinks: true })
    const files = [...(await entriesOf(join(folder, COPY_DIR))).values()].filter((kind) => kind !== 'dir').length
    const meta = { at: now.toISOString(), session, reason, files }
    await writeJson(join(folder, 'meta.json'), meta)
    return { skill, id, ...meta }
  }

  async list(): Promise<SkillSnapshot[]> {
    const all: SkillSnapshot[] = []
    for (const skill of await this.#names(this.#root)) {
      if (!SKILL_NAME.test(skill)) continue
      for (const id of await this.#names(join(this.#root, skill))) {
        const meta = Meta.safeParse(await readJson(join(this.#root, skill, id, 'meta.json')))
        if (meta.success && ID.test(id)) all.push({ skill, id, ...meta.data })
      }
    }
    return all.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
  }

  async #names(dir: string): Promise<string[]> {
    return readdir(dir).catch((error: unknown) => (hasCode(error, 'ENOENT') ? [] : Promise.reject(error as Error)))
  }

  async hasReviewSnapshot(skill: string, session: string): Promise<boolean> {
    return (await this.list()).some((snapshot) => snapshot.skill === skill && snapshot.session === session && snapshot.reason === 'review')
  }

  async discard(skill: string, id: string): Promise<void> {
    await rm(this.#folder(skill, id), { recursive: true, force: true })
  }

  async #prune(skill: string): Promise<void> {
    const mine = (await this.list()).filter((snapshot) => snapshot.skill === skill)
    for (const old of mine.slice(KEPT_PER_SKILL)) await this.discard(skill, old.id)
  }

  async restore(skill: string, id: string, target: string): Promise<{ readonly restored: SkillSnapshot; readonly backup: SkillSnapshot }> {
    const folder = this.#folder(skill, id)
    const meta = Meta.safeParse(await readJson(join(folder, 'meta.json')))
    if (!meta.success) throw new SkillReviewError('not-found', `no snapshot ${id} of ${skill}`)
    const backup = await this.#write(skill, target, { session: null, reason: 'before-restore' })
    const source = join(folder, COPY_DIR)
    const wanted = await entriesOf(source)
    const present = await entriesOf(target)
    const stale = [...present].filter(([path, kind]) => wanted.get(path) !== kind).map(([path]) => path)
    for (const path of stale.sort((a, b) => b.length - a.length)) await rm(join(target, path), { recursive: true, force: true })
    await cp(source, target, { recursive: true, force: true, verbatimSymlinks: true })
    await this.#prune(skill)
    return { restored: { skill, id, ...meta.data }, backup }
  }
}
