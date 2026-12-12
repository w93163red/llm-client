import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak, Verdict } from '../../../../scripts/verify/breaks.ts'

type Guard = { readonly property: 'driver' | 'finding-stale-next' | 'finding-enable-kick' | 'finding-ask-throws' } | { readonly cfg: string; readonly rule: string }

interface Break extends BaseBreak {
  readonly guard: Guard
}

const repo = resolve(import.meta.dirname, '../../../..')
const MODELS = 'scripts/verify/formal/paper'
const DRIVER = 'plugins/paper-pipeline/src/driver.ts'
const MODEL = `${MODELS}/PaperDriver.tla`

const BREAKS: readonly Break[] = [
  {
    name: 'ensure starts a session although one still works',
    file: DRIVER,
    from: '    if (working) {\n      this.#watch(record.id, working.id)\n      return undefined\n    }\n',
    to: '',
    guard: { property: 'driver' },
  },
  {
    name: 'a disposed driver is not waited for',
    file: DRIVER,
    from: '    while (this.#inFlight.size > 0) await Promise.allSettled([...this.#inFlight])\n',
    to: '',
    guard: { property: 'driver' },
  },
  {
    name: 'one attempt more than the bound',
    file: DRIVER,
    from: '    if (children.length >= ATTEMPTS_BEFORE_STALLED + (record.retries?.[work.key] ?? 0)) {',
    to: '    if (children.length >= ATTEMPTS_BEFORE_STALLED + 1 + (record.retries?.[work.key] ?? 0)) {',
    guard: { property: 'driver' },
  },
  {
    name: 'a session cut by a restart is not an attempt',
    file: DRIVER,
    from: '    if (children.length >= ATTEMPTS_BEFORE_STALLED + (record.retries?.[work.key] ?? 0)) {',
    to: '    if (children.filter((child) => taskEnded(sessions.events(child.id))).length >= ATTEMPTS_BEFORE_STALLED + (record.retries?.[work.key] ?? 0)) {',
    guard: { property: 'driver' },
  },
  {
    name: 'the stalled gate opens at the first ended attempt',
    file: DRIVER,
    from: 'export const ATTEMPTS_BEFORE_STALLED = 2',
    to: 'export const ATTEMPTS_BEFORE_STALLED = 1',
    guard: { property: 'driver' },
  },
  {
    name: 'a kick during a tick starts a second tick',
    file: DRIVER,
    from: '    ticker.ticking ??= this.#track(this.#drain(run, ticker))',
    to: '    ticker.ticking = this.#track(this.#drain(run, ticker))',
    guard: { property: 'driver' },
  },
  {
    name: 'the end of a watched session does not kick the run',
    file: DRIVER,
    from: '      this.#unwatch(child)\n      void this.kick(run)\n',
    to: '      this.#unwatch(child)\n',
    guard: { property: 'driver' },
  },
  {
    name: 'a delegation stamped by a restart does not end a session',
    file: DRIVER,
    from: '  return session.delegation?.endedAt !== undefined || taskEnded(events)',
    to: '  return taskEnded(events)',
    guard: { property: 'driver' },
  },
  {
    name: 'a tick does not wait for the previous driver to settle',
    file: DRIVER,
    from: '    await this.#ready\n    try {',
    to: '    await Promise.resolve()\n    try {',
    guard: { property: 'finding-enable-kick' },
  },
  {
    name: 'a tick acts on a next older than a session end of the step',
    file: DRIVER,
    from: "    return this.keyedChildren(record).some((child) => stepOfKey(keyOf(child) ?? '') === step",
    to: "    return step === '' && this.keyedChildren(record).some((child) => stepOfKey(keyOf(child) ?? '') === step",
    guard: { property: 'finding-stale-next' },
  },
  {
    name: 'a tick that throws leaves no gate',
    file: DRIVER,
    from: "      ticker.state = { next: ticker.state.next, gates: [problem('tick', message)], finished: false }\n",
    to: '',
    guard: { property: 'finding-ask-throws' },
  },
  {
    name: 'model: a kick ticks before the previous driver settled',
    file: MODEL,
    from: '       THEN IF HoldUntilReady THEN',
    to: '       THEN IF FALSE THEN',
    guard: { cfg: 'PaperDriver', rule: 'OneWorkingPerKey' },
  },
  {
    name: 'model: a tick acts on a next older than a session end of the step',
    file: MODEL,
    from: '       ELSE IF EndedSince(x, k)\n',
    to: '       ELSE IF FALSE\n',
    guard: { cfg: 'PaperDriver', rule: 'NoSessionForADoneStep' },
  },
  {
    name: 'model: a tick starts a session although one still works',
    file: MODEL,
    from: '       IF Working(k) # {}\n',
    to: '       IF FALSE\n',
    guard: { cfg: 'PaperDriver', rule: 'OneWorkingPerKey' },
  },
  {
    name: 'model: the new driver does not wait for the disabled one',
    file: MODEL,
    from: 'PreviousSettled(p) == IF p = 0 THEN TRUE ELSE ~drivers[p].live \\/ (drivers[p].pc = "idle" /\\ drivers[p].starting # "wait")',
    to: 'PreviousSettled(p) == TRUE',
    guard: { cfg: 'PaperDriver', rule: 'OneWorkingPerKey' },
  },
  {
    name: 'model: one attempt more than the bound',
    file: MODEL,
    from: 'StalledBound(k) == 2 + retries[k]',
    to: 'StalledBound(k) == 3 + retries[k]',
    guard: { cfg: 'PaperDriver', rule: 'AttemptsBounded' },
  },
  {
    name: 'model: a session cut by a restart is not an attempt',
    file: MODEL,
    from: 'Attempts(k) == Cardinality(Children(k))',
    to: 'Attempts(k) == Cardinality({s \\in Children(k) : ~sessions[s].cut})',
    guard: { cfg: 'PaperDriver', rule: 'AttemptsBounded' },
  },
  {
    name: 'model: the stalled gate opens at the first ended attempt',
    file: MODEL,
    from: 'StalledBound(k) == 2 + retries[k]',
    to: 'StalledBound(k) == 1 + retries[k]',
    guard: { cfg: 'PaperDriver', rule: 'GateAtSecondAttempt' },
  },
  {
    name: 'model: the end of a watched session does not kick the run',
    file: MODEL,
    from: '       THEN KickRec([drivers[i] EXCEPT !.watched = @ \\ {s}])',
    to: '       THEN [drivers[i] EXCEPT !.watched = @ \\ {s}]',
    guard: { cfg: 'PaperDriver', rule: 'NothingStranded' },
  },
  {
    name: 'model: a restart leaves the sessions it cut working',
    file: MODEL,
    from: '[sessions[n] EXCEPT !.phase = "ended", !.cut = (sessions[n].phase # "ended")]',
    to: '[sessions[n] EXCEPT !.cut = (sessions[n].phase # "ended")]',
    guard: { cfg: 'PaperDriverLive', rule: 'RunSettles' },
  },
  {
    name: 'model: a back edge runs again in a later pass',
    file: MODEL,
    from: 'Used(j, p) == \\E q \\in 0..(p - 1) : Accepted(<<Refine[j], q>>)',
    to: 'Used(j, p) == FALSE',
    guard: { cfg: 'PaperDriverBack', rule: 'EdgeOnce' },
  },
  {
    name: 'model: a refinement that lost starts a new pass',
    file: MODEL,
    from: 'ELSE IF artifacts[e] = "wins" THEN Walk(p + 1, 1)',
    to: 'ELSE IF artifacts[e] \\in {"wins", "loses"} THEN Walk(p + 1, 1)',
    guard: { cfg: 'PaperDriverBack', rule: 'PassAfterWin' },
  },
]

const firstLine = (out: string, pattern: RegExp) => out.split('\n').find((line) => pattern.test(line))?.trim() ?? ''

function property(file: string): Verdict {
  const run = spawnSync('bunx', ['vitest', 'run', '--config', join(MODELS, 'vitest.config.ts'), `${file}.prop`], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, MISHU_FORMAL_NO_SHRINK: '1', MISHU_FORMAL_SETTLE_MS: '6000' },
  })
  const out = `${run.stdout}${run.stderr}`
  const harnessCrashed = file === 'driver' && !/Property failed/.test(out)
  return { red: run.status !== 0 && !harnessCrashed, line: firstLine(out, file === 'driver' ? /Caused by: / : /AssertionError/) }
}

function tlc(cfgName: string, rule: string): Verdict {
  const dir = join(repo, '.scratch/formal-paper/breaks')
  mkdirSync(dir, { recursive: true })
  const base = readFileSync(join(repo, MODELS, `${cfgName}.cfg`), 'utf8')
  const kind = base.slice(base.search(/^PROPERT/m)).includes(`  ${rule}\n`) ? 'PROPERTY' : 'INVARIANT'
  const cfg = join(dir, `${cfgName}-${rule}.cfg`)
  writeFileSync(cfg, `${base.slice(0, base.search(/^(INVARIANT|PROPERT)/m))}CHECK_DEADLOCK FALSE\n${kind} ${rule}\n`)
  const run = spawnSync(join(repo, 'scripts/verify/formal/tlc.sh'), ['PaperDriver.tla', cfg], { cwd: join(repo, MODELS), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const out = `${run.stdout}${run.stderr}`
  return { red: /is violated|Temporal properties were violated/.test(out), line: firstLine(out, /is violated|Temporal properties were violated/) }
}

const key = (b: Break) => ('property' in b.guard ? `${b.guard.property}.prop` : `${b.guard.cfg} ${b.guard.rule}`)
const test = (b: Break) => ('property' in b.guard ? property(b.guard.property) : tlc(b.guard.cfg, b.guard.rule))

process.exitCode = await runBreaks({ repo, breaks: BREAKS, filter: process.argv.slice(2), key, test })
