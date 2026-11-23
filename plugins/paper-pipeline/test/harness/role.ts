// The fake agent's prompt hook for paper runs: plays every role of the peer-review-drafting contract
// by writing the artifact its step names in the run directory (the hook's cwd), as a scenario file says.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const PASS = 10

export interface Scenario {
  readonly scores?: readonly number[]
  readonly tasks?: readonly { readonly id: string; readonly kind: 'existing_data' | 'new_data' | 'description' }[]
  readonly skip?: Readonly<Record<string, number>>
  readonly broken?: Readonly<Record<string, number>>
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

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// Counts the attempts of one step across sessions, so a scenario can make the first n of them misbehave.
function attempt(stateDir: string, slot: string): number {
  const file = join(stateDir, `${slot.replace(/[^\w-]/g, '_')}.attempts`)
  mkdirSync(stateDir, { recursive: true })
  appendFileSync(file, '.')
  return statSync(file).size
}

function act(step: string, round: number, task: string | undefined, scenario: Scenario, broken: boolean): string[] {
  const rounds = join('rounds', String(round))
  switch (step) {
    case 'draft':
      write(join('paper', 'main.tex'), '\\documentclass{article}\n\\begin{document}\nA harness paper.\n\\end{document}\n')
      write(join('paper', 'main.pdf'), '%PDF-1.4 harness\n')
      return ['paper/main.tex', 'paper/main.pdf']
    case 'review': {
      const scores = scenario.scores ?? [5, 8]
      const score = broken ? 99 : (scores[round] ?? scores.at(-1) ?? 8)
      const review = { score, summary: `Round ${String(round)} review.`, strengths: ['clear'], weaknesses: [{ id: 'W1', text: 'needs one more experiment' }], questions: [] }
      write(join(rounds, 'review.json'), `${JSON.stringify(review, null, 2)}\n`)
      return [join(rounds, 'review.json')]
    }
    case 'plan': {
      const tasks = (scenario.tasks ?? DEFAULT_TASKS).map((t) => ({ ...t, addresses: ['W1'], goal: `answer W1 with ${t.id}`, protocol: 'run it once' }))
      write(join(rounds, 'tasks.json'), `${JSON.stringify(tasks, null, 2)}\n`)
      return [join(rounds, 'tasks.json')]
    }
    case 'code':
      write(join(rounds, 'results', `${task ?? 'task'}.md`), `Result of ${task ?? 'task'}.\n`)
      return [join(rounds, 'results', `${task ?? 'task'}.md`)]
    case 'enhance':
      appendFileSync(join('paper', 'main.tex'), `% revised in round ${String(round)}\n`)
      write(join('paper', 'main.pdf'), `%PDF-1.4 harness round ${String(round)}\n`)
      write(join(rounds, 'changes.md'), `Round ${String(round)}: answered W1.\n`)
      return ['paper/main.tex', 'paper/main.pdf', join(rounds, 'changes.md')]
    default:
      return []
  }
}

function main(): void {
  const prompt = readFileSync(0, 'utf8')
  const key = /^Paper run step (\S+)$/m.exec(prompt)?.[1]
  if (key === undefined) process.exit(PASS)
  const [run = '', , stepPart = '', roundPart = '-', taskPart = '-'] = key.split('/')
  const step = stepPart.split('~', 1)[0] ?? stepPart
  const round = roundPart === '-' ? 0 : Number(roundPart)
  const task = taskPart === '-' ? undefined : taskPart
  const slot = [step, roundPart, taskPart].join('/')
  const scenarioPath = process.env['MISHU_PAPER_HARNESS']
  const scenario = readScenario(scenarioPath)
  const stateDir = process.env['MISHU_PAPER_HARNESS_STATE'] ?? join(process.cwd(), '..', '.harness-state')
  const n = attempt(stateDir, `${run}/${slot}`)
  const release = scenario.hold?.[slot]
  if (release !== undefined) {
    while (!existsSync(release)) {
      if (process.ppid === 1) process.exit(1)
      sleep(50)
    }
  }
  if (n <= (scenario.skip?.[slot] ?? 0)) {
    process.stdout.write(`attempt ${String(n)} of ${slot} wrote nothing\n`)
    return
  }
  const written = act(step, round, task, scenario, n <= (scenario.broken?.[slot] ?? 0))
  process.stdout.write(`attempt ${String(n)} of ${slot} wrote ${written.join(', ') || 'nothing'}\n`)
}

main()
