import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface Mutant {
  readonly name: string
  readonly codeBreak: string
  readonly property: string
  readonly temporal: boolean
  readonly restart?: true
  readonly from: string
  readonly to: string
}

const mutants: readonly Mutant[] = [
  {
    name: 'restart-counted-as-crash',
    codeBreak: 'loop counts a requested restart in s.restarts and in the start failures',
    property: 'RequestedRestartsAreNotCrashes',
    temporal: false,
    restart: true,
    from: String.raw`    /\ restartCtx' = [restartCtx EXCEPT ![s] = FALSE]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, restarts, failed, refusals, asked, askedTotal>>`,
    to: String.raw`    /\ restartCtx' = [restartCtx EXCEPT ![s] = FALSE]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ restarts' = [restarts EXCEPT ![s] = @ + 1]
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, failed, refusals, asked, askedTotal>>`,
  },
  {
    name: 'restart-ends-loop',
    codeBreak: 'loop treats the cancelled run context of a restart request as a quit and returns',
    property: 'RestartReplacesNode',
    temporal: true,
    restart: true,
    from: String.raw`    /\ restartCtx' = [restartCtx EXCEPT ![s] = FALSE]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "top")`,
    to: String.raw`    /\ restartCtx' = [restartCtx EXCEPT ![s] = FALSE]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "done")`,
  },
  {
    name: 'restart-leaves-server-running',
    codeBreak: 'Restart does not cancel the run context, so the old server is never terminated',
    property: 'RestartReplacesNode',
    temporal: true,
    restart: true,
    from: String.raw`    /\ sup[s] = "select2"
    /\ (cancelled[s] \/ restartCtx[s])`,
    to: String.raw`    /\ sup[s] = "select2"
    /\ cancelled[s]`,
  },
  {
    name: 'set-before-ready',
    codeBreak: 'runOnce calls s.set(&Instance{...}) before the first select',
    property: 'ProxyTargetsReadyNode',
    temporal: false,
    from: String.raw`    /\ Goto(s, "select1")
    /\ UNCHANGED <<shell, cancelled, lockHolder, current, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal>>`,
    to: String.raw`    /\ Goto(s, "select1")
    /\ current' = [current EXCEPT ![s] = n]
    /\ UNCHANGED <<shell, cancelled, lockHolder, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal>>`,
  },
  {
    name: 'no-lifeline',
    codeBreak: 'runOnce drops cmd.ExtraFiles, so main.ts never sees the pipe close',
    property: 'NoNodeOutlivesShell',
    temporal: true,
    from: String.raw`    /\ node[n] = "ready"
    /\ ~lifeline[n]`,
    to: String.raw`    /\ node[n] = "ready"
    /\ FALSE`,
  },
  {
    name: 'terminate-without-sigkill',
    codeBreak: 'terminate skips killGroup(pgid, SIGKILL) after the grace period',
    property: 'QuitLeavesNoNode',
    temporal: false,
    from: String.raw`    /\ node' = [node EXCEPT ![Cur(s)] = IF @ \in Alive THEN "dead" ELSE @]`,
    to: String.raw`    /\ node' = node`,
  },
  {
    name: 'release-before-stop',
    codeBreak: 'shutdown calls f.lock.Release() before f.sup.Stop() returns',
    property: 'OneSupervisor',
    temporal: false,
    from: String.raw`    /\ shell[s] = "stopping"
    /\ sup[s] = "done"
`,
    to: String.raw`    /\ shell[s] = "stopping"
`,
  },
  {
    name: 'acquire-ignores-flock',
    codeBreak: 'lock.Acquire treats EWOULDBLOCK as success',
    property: 'OneSupervisor',
    temporal: false,
    from: String.raw`    /\ shell[s] = "init"
    /\ lockHolder = None
`,
    to: String.raw`    /\ shell[s] = "init"
`,
  },
  {
    name: 'restart-without-terminate',
    codeBreak: 'runOnce returns on a readiness error without calling terminate',
    property: 'OneNodePerShell',
    temporal: false,
    from: String.raw`    /\ ready[Cur(s)] = "err"
    /\ node' = [node EXCEPT ![Cur(s)] = AfterSigterm(@)]
    /\ Goto(s, "term")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal>>`,
    to: String.raw`    /\ ready[Cur(s)] = "err"
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal>>`,
  },
  {
    name: 'no-server-lock',
    codeBreak: 'createMishuServer does not call acquireDataDirLock before it opens the store',
    property: 'OneServerPerDataDir',
    temporal: false,
    from: String.raw`    /\ node[n] = "starting"
    /\ \A m \in Nodes : node[m] \notin Holding
`,
    to: String.raw`    /\ node[n] = "starting"
`,
  },
  {
    name: 'no-restart',
    codeBreak: 'loop returns after the first crash instead of restarting',
    property: 'RestartAfterDeath',
    temporal: true,
    from: String.raw`    /\ restarts' = [restarts EXCEPT ![s] = @ + 1]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "delay")`,
    to: String.raw`    /\ restarts' = [restarts EXCEPT ![s] = @ + 1]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "done")`,
  },
  {
    name: 'locked-exit-counted-as-crash',
    codeBreak: 'runOnce returns the generic exit error for exit code 3, so loop counts a restart and logs a crash',
    property: 'RefusalsAreNotCrashes',
    temporal: false,
    from: String.raw`    /\ ~restartCtx[s]
    /\ node[Cur(s)] # "refused"
`,
    to: String.raw`    /\ ~restartCtx[s]
`,
  },
  {
    name: 'wait-unbounded',
    codeBreak: 'refusalStreak.next never returns the give-up error',
    property: 'WaitIsBounded',
    temporal: false,
    from: String.raw`    /\ IF waits[s] + 1 > MaxWaits`,
    to: String.raw`    /\ IF FALSE`,
  },
  {
    name: 'give-up-silent',
    codeBreak: 'run ignores sup.GaveUp() and runWindow does not start announceStartFailure, so a supervisor that gave up leaves a shell with no server and no message',
    property: 'GiveUpIsSurfaced',
    temporal: true,
    from: String.raw`    /\ shell[s] = "running"
    /\ failed[s]
`,
    to: String.raw`    /\ shell[s] = "running"
    /\ FALSE
`,
  },
  {
    name: 'backoff-never-ends',
    codeBreak: 'loop waits on a backoff timer that never fires',
    property: 'RetryAfterRefusal',
    temporal: true,
    from: String.raw`BackoffOver(s) ==
    /\ sup[s] = "backoff"
`,
    to: String.raw`BackoffOver(s) ==
    /\ sup[s] = "backoff"
    /\ FALSE
`,
  },
  {
    name: 'done-never-closed',
    codeBreak: 'Start drops `defer close(s.done)`, so Stop waits forever',
    property: 'QuitFinishes',
    temporal: true,
    from: String.raw`    /\ shell[s] = "stopping"
    /\ sup[s] = "done"
`,
    to: String.raw`    /\ shell[s] = "stopping"
    /\ sup[s] = "never"
`,
  },
]

const skill = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(skill, '../../..')
const spec = readFileSync(join(skill, 'model/ShellSupervisor.tla'), 'utf8')
const only = process.argv[2]
const picked = only === undefined ? mutants : mutants.filter((m) => m.name === only)
if (picked.length === 0) {
  console.error(`no mutant named ${String(only)}; known: ${mutants.map((m) => m.name).join(', ')}`)
  process.exit(2)
}

let failed = 0
for (const mutant of picked) {
  const hits = spec.split(mutant.from).length - 1
  if (hits !== 1) {
    console.log(`STALE ${mutant.name}: its anchor text occurs ${String(hits)} times in ShellSupervisor.tla, want 1`)
    failed++
    continue
  }
  const dir = join(repo, '.scratch/formal-shell/mutants', mutant.name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'ShellSupervisor.tla'), spec.replace(mutant.from, mutant.to))
  writeFileSync(
    join(dir, 'ShellSupervisor.cfg'),
    [
      'SPECIFICATION Spec',
      'CONSTANTS',
      '    Shells = {s1, s2}',
      `    MaxFailures = ${mutant.restart === true ? '0' : '1'}`,
      '    MaxWaits = 1',
      `    MaxRefusals = ${mutant.restart === true ? '1' : '2'}`,
      `    MaxRestartRequests = ${mutant.restart === true ? '1' : '0'}`,
      '    None = None',
      'CHECK_DEADLOCK FALSE',
      `${mutant.temporal ? 'PROPERTIES' : 'INVARIANTS'} ${mutant.property}`,
      '',
    ].join('\n'),
  )
  const run = spawnSync(join(repo, 'scripts/verify/formal/tlc.sh'), [join(dir, 'ShellSupervisor.tla')], {
    cwd: dir,
    encoding: 'utf8',
  })
  const output = run.stdout + run.stderr
  writeFileSync(join(dir, 'tlc.out'), output)
  const expected = mutant.temporal ? `Temporal properties were violated` : `Invariant ${mutant.property} is violated`
  if (output.includes(expected)) {
    console.log(`CAUGHT ${mutant.name}: ${mutant.codeBreak} -> ${mutant.property} fails`)
  } else {
    console.log(`MISSED ${mutant.name}: ${mutant.codeBreak}; TLC output in ${join(dir, 'tlc.out')}`)
    failed++
  }
}
process.exit(failed === 0 ? 0 : 1)
