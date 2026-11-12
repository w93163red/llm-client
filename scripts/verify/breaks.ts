import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Break {
  readonly name: string
  readonly file: string
  readonly from: string
  readonly to: string
}

export interface Verdict {
  readonly red: boolean
  readonly line: string
}

export interface BreakRun<B extends Break> {
  readonly repo: string
  readonly breaks: readonly B[]
  readonly filter: readonly string[]
  readonly key: (b: B) => string
  readonly test: (b: B) => Verdict | Promise<Verdict>
}

const ALL_CAUGHT = 0
const MISSED_OR_LEFT_BEHIND = 1
const REFUSED_TO_START = 2
const INTERRUPTED = 130

export async function runBreaks<B extends Break>({ repo, breaks, filter, key, test }: BreakRun<B>): Promise<number> {
  const selected = breaks.filter((b) => filter.length === 0 || filter.some((word) => b.name.includes(word) || key(b) === word))
  const touched = [...new Set(breaks.map((b) => b.file))]
  const lock = join(repo, '.scratch/breaks.lock')
  const dirty = () => spawnSync('git', ['diff', '--quiet', '--', ...touched], { cwd: repo }).status !== 0

  mkdirSync(join(repo, '.scratch'), { recursive: true })
  try {
    mkdirSync(lock)
  } catch {
    console.error(`another breaks run holds ${lock}; if none is running, remove that directory`)
    return REFUSED_TO_START
  }

  let current: { path: string; original: string } | null = null
  const restore = () => {
    if (current) writeFileSync(current.path, current.original)
    current = null
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      restore()
      rmSync(lock, { recursive: true, force: true })
      process.exit(INTERRUPTED)
    })
  }

  let caught = 0
  try {
    if (dirty()) {
      console.error(`git diff shows uncommitted changes in ${touched.join(', ')}; commit or restore them first`)
      return REFUSED_TO_START
    }
    for (const b of selected) {
      const path = join(repo, b.file)
      const original = readFileSync(path, 'utf8')
      if (original.split(b.from).length !== 2) {
        console.log(`MISSING  ${b.name}: the text to break is not in ${b.file} exactly once`)
        continue
      }
      current = { path, original }
      let verdict: string
      try {
        writeFileSync(path, original.replace(b.from, () => b.to))
        const result = await test(b)
        verdict = result.red ? `RED      ${b.name} -> ${key(b)}: ${result.line}` : `GREEN    ${b.name} -> ${key(b)} did not catch it`
        if (result.red) caught += 1
      } finally {
        restore()
      }
      console.log(verdict)
    }
    console.log(`${String(caught)} of ${String(selected.length)} breaks caught`)
    if (dirty()) {
      console.log(`a break was left behind: git diff -- ${touched.join(' ')}`)
      return MISSED_OR_LEFT_BEHIND
    }
    return caught === selected.length ? ALL_CAUGHT : MISSED_OR_LEFT_BEHIND
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}
