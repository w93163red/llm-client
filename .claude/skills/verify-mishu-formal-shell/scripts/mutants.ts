import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface Mutant {
  readonly name: string
  readonly codeBreak: string
  readonly property: string
  readonly temporal: boolean
  readonly restart?: true
  readonly pick?: true
  readonly from: string
  readonly to: string
}

const mutants: readonly Mutant[] = [
  {
    name: 'restart-counted-as-crash',
    codeBreak: 'loop counts a requested restart in s.restarts',
    property: 'RequestedRestartsAreNotCrashes',
    temporal: false,
    restart: true,
    from: String.raw`    /\ restartCtx' = [restartCtx EXCEPT ![s] = FALSE]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, restarts, failed, refusals, asked, askedTotal, dialog, picks>>`,
    to: String.raw`    /\ restartCtx' = [restartCtx EXCEPT ![s] = FALSE]
    /\ waits' = [waits EXCEPT ![s] = 0]
    /\ restarts' = [restarts EXCEPT ![s] = @ + 1]
    /\ Goto(s, "top")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, failed, refusals, asked, askedTotal, dialog, picks>>`,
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
    /\ UNCHANGED <<shell, cancelled, lockHolder, current, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal, dialog, picks>>`,
    to: String.raw`    /\ Goto(s, "select1")
    /\ current' = [current EXCEPT ![s] = n]
    /\ UNCHANGED <<shell, cancelled, lockHolder, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal, dialog, picks>>`,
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
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, lifeline, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal, dialog, picks>>`,
    to: String.raw`    /\ ready[Cur(s)] = "err"
    /\ Goto(s, "ret")
    /\ UNCHANGED <<shell, cancelled, lockHolder, gen, current, node, lifeline, exited, ready, failures, waits, restarts, failed, refusals, restartCtx, asked, askedTotal, dialog, picks>>`,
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
  {
    name: 'second-dialog-while-open',
    codeBreak: 'requestPick drops the `g.picking.TryLock()` guard, so a second request opens a second chooser while one is open',
    property: 'OneDialogPerShell',
    temporal: false,
    pick: true,
    from: String.raw`    /\ dialog' = [dialog EXCEPT ![s] = IF @ = 0 THEN 1 ELSE @]`,
    to: String.raw`    /\ dialog' = [dialog EXCEPT ![s] = @ + 1]`,
  },
  {
    name: 'quit-waits-for-dialog',
    codeBreak: 'shutdown waits for the open chooser: http.Server.Shutdown has no timeout and no Close after it, so a chooser that nobody answers keeps the quit from finishing',
    property: 'QuitFinishes',
    temporal: true,
    pick: true,
    from: String.raw`    /\ shell[s] = "stopping"
    /\ sup[s] = "done"
    /\ shell' = [shell EXCEPT ![s] = "exited"]`,
    to: String.raw`    /\ shell[s] = "stopping"
    /\ sup[s] = "done"
    /\ dialog[s] = 0
    /\ shell' = [shell EXCEPT ![s] = "exited"]`,
  },
]

interface GoMutant {
  readonly name: string
  readonly codeBreak: string
  readonly caughtBy: string
  readonly run: string
  readonly expected: string
  readonly from: string
  readonly to: string
}

const goMutants: readonly GoMutant[] = [
  {
    name: 'pick-without-cookie',
    codeBreak: 'ServeHTTP answers the folder route before it checks the cookie',
    caughtBy: 'FuzzGate seed',
    run: '^FuzzGate$',
    expected: 'without the mishu_shell cookie ran the folder dialog',
    from: '\tcookie, err := r.Cookie(CookieName)\n',
    to: '\tif r.URL.Path == PickPath {\n\t\tg.requestPick(w, r)\n\t\treturn\n\t}\n\tcookie, err := r.Cookie(CookieName)\n',
  },
  {
    name: 'pick-any-method',
    codeBreak: 'requestPick drops the POST-only check',
    caughtBy: 'FuzzGate seed',
    run: '^FuzzGate$',
    expected: 'a GET request ran the folder dialog',
    from: 'func (g *gate) requestPick(w http.ResponseWriter, r *http.Request) {\n\tif r.Method != http.MethodPost {',
    to: 'func (g *gate) requestPick(w http.ResponseWriter, r *http.Request) {\n\tif false {',
  },
  {
    name: 'pick-foreign-origin',
    codeBreak: 'requestPick drops the loopback Origin check',
    caughtBy: 'FuzzGate seed',
    run: '^FuzzGate$',
    expected: 'with Origin "http://evil.example" ran the folder dialog',
    from: '\tif !loopbackOrigin(r.Header.Get("Origin")) {\n\t\thttp.Error(w, "forbidden", http.StatusForbidden)\n\t\treturn\n\t}\n\tvar body struct {\n\t\tStart string',
    to: '\tif false {\n\t\thttp.Error(w, "forbidden", http.StatusForbidden)\n\t\treturn\n\t}\n\tvar body struct {\n\t\tStart string',
  },
  {
    name: 'pick-forwarded-to-node',
    codeBreak: 'ServeHTTP does not route PickPath to the shell, so the request goes to Node',
    caughtBy: 'FuzzGate seed',
    run: '^FuzzGate$',
    expected: 'a request for /__mishu/pick-folder reached Node',
    from: '\tif r.URL.Path == PickPath {',
    to: '\tif r.URL.Path == PickPath+"-off" {',
  },
  {
    name: 'pick-prefix-match',
    codeBreak: 'ServeHTTP matches every path that starts with PickPath',
    caughtBy: 'FuzzGate seed',
    run: '^FuzzGate$',
    expected: 'a request for "/__mishu/pick-folder/" ran the folder dialog',
    from: '\tif r.URL.Path == PickPath {',
    to: '\tif strings.HasPrefix(r.URL.Path, PickPath) {',
  },
  {
    name: 'pick-runs-twice',
    codeBreak: 'requestPick calls the chooser twice for one request',
    caughtBy: 'FuzzGate seed',
    run: '^FuzzGate$',
    expected: 'one request ran the folder dialog 2 times',
    from: '\tpath, chosen, err := g.pick(body.Start)\n',
    to: '\t_, _, _ = g.pick(body.Start)\n\tpath, chosen, err := g.pick(body.Start)\n',
  },
  {
    name: 'pick-no-lock',
    codeBreak: 'requestPick drops the `g.picking.TryLock()` guard',
    caughtBy: 'TestPickRouteOpensOnlyOneChooserAtATime',
    run: '^TestPickRouteOpensOnlyOneChooserAtATime$',
    expected: '--- FAIL: TestPickRouteOpensOnlyOneChooserAtATime',
    from: '\tif !g.picking.TryLock() {\n\t\twriteJSON(w, http.StatusConflict, map[string]string{"error": "a folder chooser is already open"})\n\t\treturn\n\t}\n\tdefer g.picking.Unlock()\n',
    to: '',
  },
]

const skill = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(skill, '../../..')
const spec = readFileSync(join(skill, 'model/ShellSupervisor.tla'), 'utf8')
const proxyDir = join(repo, 'apps/shell/internal/proxy')
const proxySource = readFileSync(join(proxyDir, 'proxy.go'), 'utf8')
const goDirective = readFileSync(join(repo, 'apps/shell/go.mod'), 'utf8').match(/^go \S+$/m)?.[0] ?? 'go 1.24'
const only = process.argv[2]
const pickedModel = only === undefined ? mutants : mutants.filter((m) => m.name === only)
const pickedGo = only === undefined ? goMutants : goMutants.filter((m) => m.name === only)
if (pickedModel.length + pickedGo.length === 0) {
  const known = [...mutants, ...goMutants].map((m) => m.name).join(', ')
  console.error(`no mutant named ${String(only)}; known: ${known}`)
  process.exit(2)
}

function budgets(mutant: Mutant): { failures: number; refusals: number; waits: number; restarts: number; picks: number } {
  if (mutant.restart === true) return { failures: 0, refusals: 1, waits: 1, restarts: 1, picks: 0 }
  if (mutant.pick === true) return { failures: 0, refusals: 0, waits: 0, restarts: 0, picks: 2 }
  return { failures: 1, refusals: 2, waits: 1, restarts: 0, picks: 0 }
}

let failed = 0
for (const mutant of pickedModel) {
  const hits = spec.split(mutant.from).length - 1
  if (hits !== 1) {
    console.log(`STALE ${mutant.name}: its anchor text occurs ${String(hits)} times in ShellSupervisor.tla, want 1`)
    failed++
    continue
  }
  const dir = join(repo, '.scratch/formal-shell/mutants', mutant.name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'ShellSupervisor.tla'), spec.replace(mutant.from, mutant.to))
  const b = budgets(mutant)
  writeFileSync(
    join(dir, 'ShellSupervisor.cfg'),
    [
      'SPECIFICATION Spec',
      'CONSTANTS',
      '    Shells = {s1, s2}',
      `    MaxFailures = ${String(b.failures)}`,
      `    MaxWaits = ${String(b.waits)}`,
      `    MaxRefusals = ${String(b.refusals)}`,
      `    MaxRestartRequests = ${String(b.restarts)}`,
      `    MaxPicks = ${String(b.picks)}`,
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

for (const mutant of pickedGo) {
  const hits = proxySource.split(mutant.from).length - 1
  if (hits !== 1) {
    console.log(`STALE ${mutant.name}: its anchor text occurs ${String(hits)} times in proxy.go, want 1`)
    failed++
    continue
  }
  const dir = join(repo, '.scratch/formal-shell/go-mutants', mutant.name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  for (const file of readdirSync(proxyDir)) {
    if (file.endsWith('.go')) copyFileSync(join(proxyDir, file), join(dir, file))
  }
  writeFileSync(join(dir, 'proxy.go'), proxySource.replace(mutant.from, mutant.to))
  writeFileSync(join(dir, 'go.mod'), `module mutant\n\n${goDirective}\n`)
  const run = spawnSync('go', ['test', '-count=1', '-run', mutant.run, '.'], { cwd: dir, encoding: 'utf8' })
  const output = run.stdout + run.stderr
  writeFileSync(join(dir, 'go-test.out'), output)
  if (run.status !== 0 && output.includes(mutant.expected)) {
    console.log(`CAUGHT ${mutant.name}: ${mutant.codeBreak} -> ${mutant.caughtBy} fails`)
  } else {
    console.log(`MISSED ${mutant.name}: ${mutant.codeBreak}; go test output in ${join(dir, 'go-test.out')}`)
    failed++
  }
}
process.exit(failed === 0 ? 0 : 1)
