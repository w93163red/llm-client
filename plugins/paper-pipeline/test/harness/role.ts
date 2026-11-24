import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const PASS = 10
const FAIL = 11
const PARK = 12

export interface Scenario {
  readonly scores?: readonly number[]
  readonly tasks?: readonly { readonly id: string; readonly kind: 'existing_data' | 'new_data' | 'description' }[]
  readonly skip?: Readonly<Record<string, number>>
  readonly broken?: Readonly<Record<string, number>>
  readonly park?: Readonly<Record<string, number>>
  readonly fail?: Readonly<Record<string, number>>
  readonly hold?: Readonly<Record<string, string>>
}

const DEFAULT_TASKS: NonNullable<Scenario['tasks']> = [{ id: 't1', kind: 'existing_data' }]

function readScenario(path: string | undefined): Scenario {
  if (path === undefined || !existsSync(path)) return {}
  return JSON.parse(readFileSync(path, 'utf8')) as Scenario
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function recordAttempt(stateDir: string, slot: string): number {
  const file = join(stateDir, `${slot.replace(/[^\w-]/g, '_')}.attempts`)
  mkdirSync(stateDir, { recursive: true })
  appendFileSync(file, '.')
  return statSync(file).size
}

function act(role: string, round: number, task: string | undefined, scenario: Scenario, broken: boolean): string[] {
  const rounds = join('rounds', String(round))
  switch (role) {
    case 'drafter':
    case 'ghost-drafter':
      write(join('paper', 'main.tex'), '\\documentclass{article}\n\\begin{document}\nA harness paper.\n\\end{document}\n')
      write(join('paper', 'main.pdf'), '%PDF-1.4 harness\n')
      return ['paper/main.tex', 'paper/main.pdf']
    case 'reviewer': {
      const scores = scenario.scores ?? [5, 8]
      const score = broken ? 99 : (scores[round] ?? scores.at(-1) ?? 8)
      const review = { score, summary: `Round ${String(round)} review.`, strengths: ['clear'], weaknesses: [{ id: 'W1', text: 'needs one more experiment' }], questions: [] }
      write(join(rounds, 'review.json'), `${JSON.stringify(review, null, 2)}\n`)
      return [join(rounds, 'review.json')]
    }
    case 'rebuttal-planner': {
      const tasks = (scenario.tasks ?? DEFAULT_TASKS).map((t) => ({ ...t, addresses: ['W1'], goal: `answer W1 with ${t.id}`, protocol: 'run it once' }))
      write(join(rounds, 'tasks.json'), `${JSON.stringify(tasks, null, 2)}\n`)
      return [join(rounds, 'tasks.json')]
    }
    case 'rebuttal-coder':
      write(join(rounds, 'results', `${task ?? 'task'}.md`), `Result of ${task ?? 'task'}.\n`)
      return [join(rounds, 'results', `${task ?? 'task'}.md`)]
    case 'enhancer':
      appendFileSync(join('paper', 'main.tex'), `% revised in round ${String(round)}\n`)
      write(join('paper', 'main.pdf'), `%PDF-1.4 harness round ${String(round)}\n`)
      write(join(rounds, 'changes.md'), `Round ${String(round)}: answered W1.\n`)
      return ['paper/main.tex', 'paper/main.pdf', join(rounds, 'changes.md')]
    default:
      return []
  }
}

async function main(): Promise<void> {
  const prompt = readFileSync(0, 'utf8')
  const key = /^Paper run step (\S+) \(\w+\)$/m.exec(prompt)?.[1]
  if (key === undefined) process.exit(PASS)
  const slot = key.split('~', 1)[0] ?? key
  const [passPart = 'p0', , roundPart = 'r0', role = '', task] = slot.split('/')
  const scenario = readScenario(process.env['MISHU_PAPER_HARNESS'])
  const stateDir = process.env['MISHU_PAPER_HARNESS_STATE'] ?? join(process.cwd(), '..', '.harness-state')
  const n = recordAttempt(stateDir, `${basename(process.cwd())}/${slot}`)
  const release = scenario.hold?.[slot]
  if (release !== undefined) {
    while (!existsSync(release)) {
      if (process.ppid === 1) process.exit(1)
      await delay(50)
    }
  }
  const parkMs = scenario.park?.[slot]
  if (parkMs !== undefined && n === 1) {
    process.stdout.write(String(parkMs))
    process.exit(PARK)
  }
  if (n <= (scenario.fail?.[slot] ?? 0)) {
    process.stderr.write('Insufficient balance or no resource package. Please recharge.')
    process.exit(FAIL)
  }
  if (n <= (scenario.skip?.[slot] ?? 0)) {
    process.stdout.write(`attempt ${String(n)} of ${slot} wrote nothing\n`)
    return
  }
  const paper = join(`pass-${passPart.slice(1)}`, '07-paper')
  mkdirSync(paper, { recursive: true })
  process.chdir(paper)
  const written = act(role, Number(roundPart.slice(1)), task, scenario, n <= (scenario.broken?.[slot] ?? 0))
  process.stdout.write(`attempt ${String(n)} of ${slot} wrote ${written.join(', ') || 'nothing'}\n`)
}

await main()
