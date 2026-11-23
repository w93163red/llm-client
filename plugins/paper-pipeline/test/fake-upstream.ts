import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NextStep, Upstream } from '../src/upstream.ts'

interface RunJson {
  max_rounds: number
  threshold: number
}

interface Task {
  readonly id: string
  readonly kind: string
}

// An in-process stand-in for loop.py next, over the same files peer-review-drafting checks.
export class FakeUpstream implements Upstream {
  readonly calls: string[] = []
  inputsChanged: string[] = []

  async init(_upstream: string, dir: string, target: string): Promise<void> {
    this.calls.push(`init ${dir}`)
    await mkdir(dir, { recursive: true })
    await copyFile(target, join(dir, 'target.pdf'))
    await this.#save(dir, { max_rounds: 2, threshold: 8 })
  }

  async next(_upstream: string, dir: string): Promise<NextStep> {
    this.calls.push(`next ${dir}`)
    const pass = 1
    if (this.inputsChanged.length > 0) {
      const list = this.inputsChanged.map((file) => `'${file}'`).join(', ')
      return { kind: 'invalid', pass, error: `${join(dir, 'inputs.lock.json')}: inputs changed since they were pinned at 2026-11-23T00:00:00Z (first next): [${list}]. Any stage that read the old version must run again` }
    }
    const cfg = await this.#load(dir)
    if (!existsSync(join(dir, 'paper', 'main.pdf'))) return { kind: 'role', step: 'draft', pass }
    const scores: number[] = []
    for (let k = 0; k <= cfg.max_rounds; k++) {
      const rnd = join(dir, 'rounds', String(k))
      if (!existsSync(join(rnd, 'review.json'))) return { kind: 'role', step: 'review', pass, round: k, scores: [...scores] }
      const review = JSON.parse(await readFile(join(rnd, 'review.json'), 'utf8')) as { score: number }
      if (review.score < 1 || review.score > 10) return { kind: 'invalid', pass, error: `${join(rnd, 'review.json')}: score must be a number from 1 to 10, got ${String(review.score)}` }
      scores.push(review.score)
      if (review.score >= cfg.threshold) return { kind: 'done', pass, reason: 'accepted', scores }
      if (k === cfg.max_rounds) return { kind: 'done', pass, reason: 'round budget spent', scores }
      if (!existsSync(join(rnd, 'tasks.json'))) return { kind: 'role', step: 'plan', pass, round: k }
      const tasks = JSON.parse(await readFile(join(rnd, 'tasks.json'), 'utf8')) as Task[]
      for (const [kind, folder, step] of [['new_data', 'author_responses', 'ask_authors'], ['existing_data', 'results', 'code']] as const) {
        const pending = tasks.filter((t) => t.kind === kind && !existsSync(join(rnd, folder, `${t.id}.md`))).map((t) => t.id)
        if (pending.length === 0) continue
        return step === 'ask_authors' ? { kind: 'ask-authors', pass, round: k, tasks: pending } : { kind: 'role', step, pass, round: k, tasks: pending }
      }
      if (!existsSync(join(rnd, 'changes.md'))) return { kind: 'role', step: 'enhance', pass, round: k }
    }
    return { kind: 'done', pass, reason: 'accepted', scores }
  }

  repin(_upstream: string, dir: string, reason: string): Promise<void> {
    this.calls.push(`repin ${dir} ${reason}`)
    this.inputsChanged = []
    return Promise.resolve()
  }

  async extend(_upstream: string, dir: string, rounds: number, reason: string): Promise<void> {
    this.calls.push(`extend ${dir} ${String(rounds)} ${reason}`)
    const cfg = await this.#load(dir)
    await this.#save(dir, { ...cfg, max_rounds: cfg.max_rounds + rounds })
  }

  async #load(dir: string): Promise<RunJson> {
    return JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')) as RunJson
  }

  async #save(dir: string, cfg: RunJson): Promise<void> {
    await writeFile(join(dir, 'run.json'), `${JSON.stringify(cfg)}\n`)
  }
}
