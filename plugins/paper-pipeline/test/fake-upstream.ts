import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { PaperPassCause, PaperRoleId } from '@mishu/protocol'
import { CONTRACT } from '../src/upstream.ts'
import type { Described, NextStep, Upstream, UpstreamSession } from '../src/upstream.ts'
import { DEFAULT_STAGE_TABLE, ROLES } from '../src/stages.ts'

interface RunJson {
  max_rounds: number
  threshold: number
}

interface Task {
  readonly id: string
  readonly kind: string
}

const common: { readonly contract: typeof CONTRACT; readonly passes: PaperPassCause[] } = { contract: CONTRACT, passes: ['start'] }

// An in-process research-pipeline/1 `next` over the peer-review-drafting files of pass 0 (3.5 only):
// draft, review, plan, code or ask the authors, enhance, review again, until the score or the round budget.
export class FakeUpstream implements Upstream {
  readonly calls: string[] = []
  inputsChanged: string[] = []
  described: Described = { contract: CONTRACT, stages: DEFAULT_STAGE_TABLE.map((stage) => ({ ...stage })), roles: Object.entries(ROLES).map(([id, row]) => ({ id, stage: row.stage, a2: row.a2 })) }
  draftRole: PaperRoleId = 'drafter'

  describe(): Promise<Described> {
    return Promise.resolve(this.described)
  }

  async init(_upstream: string, dir: string, target: string): Promise<void> {
    this.calls.push(`init ${dir}`)
    await mkdir(join(dir, 'target'), { recursive: true })
    await copyFile(target, join(dir, 'target', basename(target)))
    await this.#save(dir, { max_rounds: 2, threshold: 8 })
  }

  async next(upstream: string, dir: string): Promise<NextStep> {
    this.calls.push(`next ${dir}`)
    if (this.inputsChanged.length > 0) {
      return { ...common, step: 'invalid', kind: 'inputs', files: [...this.inputsChanged], error: `${join(dir, 'pass-0', '07-paper', 'inputs.lock.json')}: inputs changed since they were pinned` }
    }
    const paper = join(dir, 'pass-0', '07-paper')
    const session = (role: PaperRoleId, round: number, artifact: string, task?: string, error?: string): UpstreamSession => {
      const stage = role === this.draftRole ? 'draft' : 'review'
      const prompt = [
        `Read ${join(upstream, 'skills', 'research-pipeline', 'roles', `${role}.md`)} in full and follow it.`,
        `Run directory: ${dir}. Round: ${String(round)}.${task === undefined ? '' : ` Task: ${task}.`} Write ${artifact} last.`,
      ].join(' ')
      return {
        key: ['p0', stage, `r${String(round)}`, role, ...(task === undefined ? [] : [task])].join('/'),
        pass: 0,
        stage,
        section: '3.5',
        round,
        role,
        side: role === this.draftRole ? 'candidate' : role === 'reviewer' ? 'critic' : 'refine',
        ...(task === undefined ? {} : { task }),
        artifact,
        inputs: [],
        prompt: error === undefined ? prompt : `${prompt}\n\nThe last session for this step left an invalid artifact. Fix it:\n${error}`,
      }
    }
    const run = (...sessions: UpstreamSession[]): NextStep => ({ ...common, step: 'run', sessions })
    const exported = { pass: 0, paper: 'pass-0/07-paper/paper/main.pdf', idea: 'idea.md', results: 'results.md', codebase: 'code' }
    const accepted: NextStep = { ...common, step: 'done', reason: 'accepted', export: exported }
    const cfg = await this.#load(dir)
    if (!existsSync(join(paper, 'paper', 'main.pdf'))) return run(session(this.draftRole, 0, join(paper, 'paper', 'main.pdf')))
    for (let k = 0; k <= cfg.max_rounds; k++) {
      const rnd = join(paper, 'rounds', String(k))
      if (!existsSync(join(rnd, 'review.json'))) return run(session('reviewer', k, join(rnd, 'review.json')))
      const review = JSON.parse(await readFile(join(rnd, 'review.json'), 'utf8')) as { score: number }
      if (review.score < 1 || review.score > 10) {
        const error = `${join(rnd, 'review.json')}: score must be a number from 1 to 10, got ${String(review.score)}`
        return { ...common, step: 'invalid', kind: 'artifact', error, session: session('reviewer', k, join(rnd, 'review.json'), undefined, error) }
      }
      if (review.score >= cfg.threshold) return accepted
      if (k === cfg.max_rounds) return { ...common, step: 'done', reason: 'budget-spent', budget: 'peer_review_rounds', export: exported }
      if (!existsSync(join(rnd, 'tasks.json'))) return run(session('rebuttal-planner', k, join(rnd, 'tasks.json')))
      const tasks = JSON.parse(await readFile(join(rnd, 'tasks.json'), 'utf8')) as Task[]
      const waiting = (kind: string, folder: string) => tasks.filter((t) => t.kind === kind && !existsSync(join(rnd, folder, `${t.id}.md`))).map((t) => t.id)
      const asked = waiting('new_data', 'author_responses')
      if (asked.length > 0) return { ...common, step: 'ask_authors', pass: 0, stage: 'review', round: k, tasks: asked, plan: join(rnd, 'tasks.json'), dir: join(rnd, 'author_responses') }
      const coded = waiting('existing_data', 'results')
      if (coded.length > 0) return run(...coded.map((task) => session('rebuttal-coder', k, join(rnd, 'results', `${task}.md`), task)))
      if (!existsSync(join(rnd, 'changes.md'))) return run(session('enhancer', k, join(rnd, 'changes.md')))
    }
    return accepted
  }

  repin(_upstream: string, dir: string, reason: string): Promise<void> {
    this.calls.push(`repin ${dir} ${reason}`)
    this.inputsChanged = []
    return Promise.resolve()
  }

  async extend(_upstream: string, dir: string, budget: string, by: number, reason: string): Promise<void> {
    this.calls.push(`extend ${dir} ${budget} ${String(by)} ${reason}`)
    const cfg = await this.#load(dir)
    await this.#save(dir, { ...cfg, max_rounds: cfg.max_rounds + by })
  }

  async #load(dir: string): Promise<RunJson> {
    return JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')) as RunJson
  }

  async #save(dir: string, cfg: RunJson): Promise<void> {
    await writeFile(join(dir, 'run.json'), `${JSON.stringify(cfg)}\n`)
  }
}
