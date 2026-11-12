import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak, Verdict } from '../../../../scripts/verify/breaks.ts'

type Guard = { readonly test: string; readonly name: string } | { readonly spec: 'CommsDelivery' | 'CommsDelegation'; readonly rule: string }

interface Break extends BaseBreak {
  readonly guard: Guard
}

const repo = resolve(import.meta.dirname, '../../../..')
const MODELS = 'scripts/verify/formal/comms'
const SESSIONS = 'plugins/acp-runtime/src/sessions.ts'
const STORE = 'plugins/acp-runtime/src/store.ts'
const COMMS = 'plugins/agent-comms/src/comms.ts'
const QUEUE = 'plugins/agent-comms/src/queue.ts'
const PLUGIN = 'plugins/agent-comms/src/index.ts'
const RUNTIME_TEST = 'plugins/acp-runtime/test/sessions.test.ts'
const COMMS_TEST = 'plugins/agent-comms/test/durable.test.ts'

const BREAKS: readonly Break[] = [
  {
    name: 'a failed transcript write still prompts',
    file: SESSIONS,
    from: '      await this.#store.syncEvents(id)\n',
    to: '      await this.#store.syncEvents(id).catch(() => undefined)\n',
    guard: { test: COMMS_TEST, name: 'fails the message instead of prompting it' },
  },
  {
    name: 'an offer prompts a message already in the transcript',
    file: SESSIONS,
    from: "      if (prior.kind === 'written') return { kind: 'in-transcript', at: prior.at }\n",
    to: '',
    guard: { test: RUNTIME_TEST, name: 'already in the transcript' },
  },
  {
    name: 'a message whose write failed is offered again',
    file: SESSIONS,
    from: "      if (prior.kind === 'failed') throw prior.error\n",
    to: '',
    guard: { test: RUNTIME_TEST, name: 'refuses the same message again' },
  },
  {
    name: 'a re-enabled comms ignores a child still running',
    file: COMMS,
    from: "      if (turn === undefined && child.status !== 'closed') this.#watchChild(child.id)\n",
    to: "      if (turn === undefined && child.status !== 'closed') continue\n",
    guard: { test: COMMS_TEST, name: 'still running across the disable and enable' },
  },
  {
    name: 'a re-enabled comms ignores a child that finished while it was off',
    file: COMMS,
    from: "const turn = child.status === 'closed' ? undefined : delegatedTurn(this.#sessions.events(child.id))",
    to: 'const turn: ReturnType<typeof delegatedTurn> = undefined',
    guard: { test: COMMS_TEST, name: 'finished while agent comms was disabled' },
  },
  {
    name: 'the startup pump opens every receiver at once',
    file: COMMS,
    from: 'Math.min(STARTUP_DELIVERY_LANES, receivers.length)',
    to: 'receivers.length',
    guard: { test: COMMS_TEST, name: 'receivers at a time' },
  },
  {
    name: 'open leaves waiting messages queued whatever the receiver does',
    file: COMMS,
    from: '    for (const to of new Set(this.#queue.waiting().map((m) => m.to))) this.#queue.refresh(to, this.#sessions.get(to)?.status)\n',
    to: '',
    guard: { test: COMMS_TEST, name: 'blocked across the disable and enable' },
  },
  {
    name: 'the plugin teardown is not awaited',
    file: PLUGIN,
    from: 'ctx.effect(() => () => Promise.all([comms.dispose(), loopback.close()]))',
    to: 'ctx.effect(() => () => { void Promise.all([comms.dispose(), loopback.close()]) })',
    guard: { test: COMMS_TEST, name: 'in flight finish' },
  },
  {
    name: 'dispose stops writing before the work in flight ends',
    file: COMMS,
    from: '    await Promise.allSettled(this.#inFlight)\n',
    to: '',
    guard: { test: COMMS_TEST, name: 'in flight finish' },
  },
  {
    name: 'the comms log is not fsynced',
    file: QUEUE,
    from: '      await syncToDisk(this.#path)\n      await this.#syncDir()\n',
    to: '',
    guard: { test: COMMS_TEST, name: 'fsyncs a sent and a failed record' },
  },
  {
    name: 'the comms transcript write is not fsynced',
    file: STORE,
    from: '    await syncToDisk(this.#eventsPath(id))\n',
    to: '',
    guard: { test: RUNTIME_TEST, name: 'fsyncs the transcript' },
  },
  {
    name: 'model: a failed write sends the prompt',
    file: `${MODELS}/CommsDelivery.tla`,
    from: '     \\E settleFirst \\in BOOLEAN :\n       mq\' = IF settleFirst THEN <<settle, Cont("turnfail", "none")>> ELSE <<Cont("turnfail", "none"), settle>>\n  /\\ IF flushOld\n     THEN /\\ oldOutcome\' = "write-failed"\n          /\\ UNCHANGED outcome\n     ELSE /\\ outcome\' = "write-failed"\n          /\\ UNCHANGED oldOutcome',
    to: '     mq\' = <<Cont(IF flushOld THEN "oldsend" ELSE "send", "none")>>\n  /\\ UNCHANGED <<outcome, oldOutcome>>',
    guard: { spec: 'CommsDelivery', rule: 'NeverLost' },
  },
  {
    name: 'model: an offer prompts a message already in the transcript',
    file: `${MODELS}/CommsDelivery.tla`,
    from: '  ELSE IF cw[m] = "written" THEN "already"\n',
    to: '',
    guard: { spec: 'CommsDelivery', rule: 'NeverDeliveredTwice' },
  },
  {
    name: 'model: enable leaves every waiting message queued',
    file: `${MODELS}/CommsDelivery.tla`,
    from: '    [] OTHER -> WaitingState(status)',
    to: '    [] OTHER -> "queued"',
    guard: { spec: 'CommsDelivery', rule: 'HeldWhileWaitingOnUser' },
  },
  {
    name: 'model: enable adopts no child that finished',
    file: `${MODELS}/CommsDelegation.tla`,
    from: "  /\\ writing' = {s \\in Ids : Assigned(s) /\\ ended[call[s].child] /\\ ~endedDisk[call[s].child] /\\ resultMsgs[s] = 0}",
    to: "  /\\ writing' = {}",
    guard: { spec: 'CommsDelegation', rule: 'EveryCallAnswers' },
  },
]

const firstLine = (out: string, pattern: RegExp) => out.split('\n').find((line) => pattern.test(line))?.trim() ?? ''

function vitest(test: string, name: string): Verdict {
  const run = spawnSync('npx', ['vitest', 'run', test, '-t', name], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const out = `${run.stdout}${run.stderr}`
  return { red: run.status !== 0 && / {5}× /.test(out), line: firstLine(out, / {5}× /) }
}

function tlc(spec: string, rule: string): Verdict {
  const dir = join(repo, '.scratch/formal-comms/breaks')
  mkdirSync(dir, { recursive: true })
  const base = readFileSync(join(repo, MODELS, `${spec}.cfg`), 'utf8')
  const kind = base.slice(base.search(/^PROPERT/m)).includes(`  ${rule}\n`) ? 'PROPERTY' : 'INVARIANT'
  const cfg = join(dir, `${spec}-${rule}.cfg`)
  writeFileSync(cfg, `${base.slice(0, base.search(/^INVARIANT/m))}CHECK_DEADLOCK FALSE\n${kind} ${rule}\n`)
  const run = spawnSync(join(repo, 'scripts/verify/formal/tlc.sh'), [`${spec}.tla`, cfg], { cwd: join(repo, MODELS), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const out = `${run.stdout}${run.stderr}`
  return { red: /is violated|Temporal properties were violated/.test(out), line: firstLine(out, /is violated|Temporal properties were violated/) }
}

const key = (b: Break) => ('test' in b.guard ? b.guard.name : `${b.guard.spec} ${b.guard.rule}`)
const test = (b: Break) => ('test' in b.guard ? vitest(b.guard.test, b.guard.name) : tlc(b.guard.spec, b.guard.rule))

process.exitCode = await runBreaks({ repo, breaks: BREAKS, filter: process.argv.slice(2), key, test })
