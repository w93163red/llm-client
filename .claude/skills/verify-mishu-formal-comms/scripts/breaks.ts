import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak, Verdict } from '../../../../scripts/verify/breaks.ts'

type Guard = { readonly test: string; readonly name: string } | { readonly property: 'durable' } | { readonly spec: 'CommsDelivery' | 'CommsDelegation' | 'CommsStartup'; readonly rule: string }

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
    name: 'the property harness leaves an existing events file writable',
    file: `${MODELS}/durable.prop.ts`,
    from: '      return chmod(path, READ_ONLY)\n',
    to: '      return undefined\n',
    guard: { property: 'durable' },
  },
  {
    name: 'the property harness leaves a missing events file uncreated',
    file: `${MODELS}/durable.prop.ts`,
    from: "      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error\n",
    to: "      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return undefined\n",
    guard: { property: 'durable' },
  },
  {
    name: 'a failed transcript write still prompts',
    file: SESSIONS,
    from: '      await this.#store.appendDurably(id, events, this.#iso())\n',
    to: '      await this.#store.appendDurably(id, events, this.#iso()).catch(() => undefined)\n',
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
    from: '    else this.#watchChild(childId)\n',
    to: '',
    guard: { test: COMMS_TEST, name: 'still running across the disable and enable' },
  },
  {
    name: 'a re-enabled comms ignores a child that finished while it was off',
    file: COMMS,
    from: '    if (turn) await this.#settleDelegation(child, turn)\n',
    to: '    if (turn) return\n',
    guard: { test: COMMS_TEST, name: 'finished while agent comms was disabled' },
  },
  {
    name: 'a re-applied instance opens its own queue next to its predecessor',
    file: COMMS,
    from: 'const queue = previous ? previous.#handOver() : await MessageQueue.open(',
    to: 'const queue = await MessageQueue.open(',
    guard: { test: COMMS_TEST, name: 'hands a delivery in flight' },
  },
  {
    name: 'a predecessor drops the child its late spawn created',
    file: COMMS,
    from: '    if (this.#disposed) {\n      this.#adoptOnLiveInstance(spawned.child.id)',
    to: '    if (this.#disposed && spawned.baseline < 0) {\n      this.#adoptOnLiveInstance(spawned.child.id)',
    guard: { test: COMMS_TEST, name: 'predecessor created after' },
  },
  {
    name: 'a child closed inside the process gets the restart text',
    file: COMMS,
    from: "      if (this.#sessions.events(child.id).some((e) => e.kind === 'user')) await this.#adoptOnLiveInstance(child.id)\n",
    to: "      if (child.status === 'closed') await this.#settleDelegation(child, 'restart')\n      else if (this.#sessions.events(child.id).some((e) => e.kind === 'user')) await this.#adoptOnLiveInstance(child.id)\n",
    guard: { test: COMMS_TEST, name: 'closed while agent comms was disabled' },
  },
  {
    name: 'a spawn whose prompt fails leaves its delegation open',
    file: COMMS,
    from: '      if (child) this.#sessions.endDelegation(child.id)\n',
    to: '',
    guard: { test: COMMS_TEST, name: 'could not be prompted' },
  },
  {
    name: 'a failed comms write keeps its user event in the transcript',
    file: STORE,
    from: '      this.#publish(entry, [...committed, ...later])\n',
    to: '      this.#publish(entry, [...added, ...later])\n',
    guard: { test: RUNTIME_TEST, name: 'keeps the unsaved user event out' },
  },
  {
    name: 'a comms user event shows while its write is pending',
    file: STORE,
    from: '    entry.heldDuringDurableWrite = []\n    let committed',
    to: '    this.#publish(id, entry, added)\n    entry.heldDuringDurableWrite = []\n    let committed',
    guard: { test: RUNTIME_TEST, name: 'shows no event while the user event write is still pending' },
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
    guard: { test: COMMS_TEST, name: 'began waiting on the user while agent comms was disabled' },
  },
  {
    name: 'the plugin teardown is not awaited',
    file: PLUGIN,
    from: 'ctx.effect(() => () => Promise.all([comms.dispose(), loopback.close()]))',
    to: 'ctx.effect(() => () => { void Promise.all([comms.dispose(), loopback.close()]) })',
    guard: { test: COMMS_TEST, name: 'in flight finish' },
  },
  {
    name: 'dispose returns before the work in flight ends',
    file: COMMS,
    from: '    await Promise.allSettled(this.#inFlight)\n',
    to: '',
    guard: { test: COMMS_TEST, name: 'in flight finish' },
  },
  {
    name: 'the comms log is not fsynced',
    file: QUEUE,
    from: '  async #makeDurable(): Promise<void> {\n',
    to: '  async #makeDurable(): Promise<void> {\n    return\n',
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
    from: '  /\\ \\E settleBeforeTurnFail \\in BOOLEAN :\n       mq\' = IF settleBeforeTurnFail THEN <<Cont("settle", "none"), Cont("turnfail", "none")>> ELSE <<Cont("turnfail", "none"), Cont("settle", "none")>>\n  /\\ outcome\' = "write-failed"\n',
    to: '  /\\ mq\' = <<Cont("send", "none")>>\n  /\\ UNCHANGED outcome\n',
    guard: { spec: 'CommsDelivery', rule: 'NeverLost' },
  },
  {
    name: 'model: a pump ignores the claim another pump holds',
    file: `${MODELS}/CommsDelivery.tla`,
    from: '  /\\ IF ~enabled \\/ delivering \\/ ~Deliverable(Head(sync).s)',
    to: '  /\\ IF ~enabled \\/ ~Deliverable(Head(sync).s)',
    guard: { spec: 'CommsDelivery', rule: 'NeverLost' },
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
  {
    name: 'model: a failed write still shows its user event',
    file: `${MODELS}/CommsDelivery.tla`,
    from: '  /\\ UNCHANGED <<liveTranscript, enabled, reapplies>>\n',
    to: '  /\\ liveTranscript\' = [liveTranscript EXCEPT ![flushMsg] = @ + 1]\n  /\\ UNCHANGED <<enabled, reapplies>>\n',
    guard: { spec: 'CommsDelivery', rule: 'TranscriptAgreesWithQueue' },
  },
  {
    name: 'model: a predecessor drops the child its late spawn created',
    file: `${MODELS}/CommsDelegation.tla`,
    from: '  /\\ adopted\' = IF call[s].mode = "assign" /\\ enabled THEN',
    to: '  /\\ adopted\' = IF call[s].mode = "assign" /\\ enabled /\\ s \\notin staleSpawns THEN',
    guard: { spec: 'CommsDelegation', rule: 'EveryCallAnswers' },
  },
  {
    name: 'model: the startup pump opens every receiver at once',
    file: `${MODELS}/CommsStartup.tla`,
    from: '  /\\ i \\in 1..StartupLanes\n',
    to: '  /\\ i \\in Slots\n',
    guard: { spec: 'CommsStartup', rule: 'AtMostLanesOpening' },
  },
]

const firstLine = (out: string, pattern: RegExp) => out.split('\n').find((line) => pattern.test(line))?.trim() ?? ''

function vitest(test: string, name: string): Verdict {
  const run = spawnSync('npx', ['vitest', 'run', test, '-t', name], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const out = `${run.stdout}${run.stderr}`
  return { red: run.status !== 0 && / {5}× /.test(out), line: firstLine(out, / {5}× /) }
}

function property(): Verdict {
  const run = spawnSync('npx', ['vitest', 'run', '--config', join(MODELS, 'vitest.config.ts')], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, MISHU_FORMAL_RUNS: '1' },
  })
  const out = `${run.stdout}${run.stderr}`
  return { red: run.status !== 0 && /Property failed/.test(out), line: firstLine(out, /Caused by: /) }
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

const key = (b: Break) => ('test' in b.guard ? b.guard.name : 'property' in b.guard ? `${b.guard.property}.prop` : `${b.guard.spec} ${b.guard.rule}`)
const test = (b: Break) => ('test' in b.guard ? vitest(b.guard.test, b.guard.name) : 'property' in b.guard ? property() : tlc(b.guard.spec, b.guard.rule))

process.exitCode = await runBreaks({ repo, breaks: BREAKS, filter: process.argv.slice(2), key, test })
