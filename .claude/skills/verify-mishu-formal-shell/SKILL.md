---
name: verify-mishu-formal-shell
description: Use after any change to the Mishu shell's supervisor, single-instance lock, shutdown order, cookie gate, the server's data-dir lock or its lifeline (apps/shell/main.go, apps/shell/app.go, apps/shell/folderdialog.go, apps/shell/internal/{supervisor,lock,proxy}, apps/server/src/main.ts startup and signal code, apps/server/src/data-dir-lock.ts, createMishuServer in apps/server/src/server.ts). Model-checks every interleaving of shells, the supervisor goroutine and Node children with TLA+ (TLC), and fuzzes the real cookie gate with Go native fuzzing. One command, about 2 minutes.
---

# Formal verification of the Mishu shell

Two checks, two tools.

| Check | Promise | Harm if broken | Tool |
|---|---|---|---|
| `model/ShellSupervisor.tla` | At most one Node child per shell; a shell's proxy forwards only to its newest Node after `waitReady` saw it answer; a dead Node is restarted; a quit leaves no Node; no Node outlives its shell, even after `kill -9` of the shell; two shells never both run a supervisor; at most one server holds the data dir, whether it was started by a shell or standalone, and a server that cannot take the lock exits; a refused start is waited out with a bounded backoff, never counted as a crash, and a wait that outlasts its bound reaches the user; a restart requested by the page replaces the Node, is never counted as a crash, and never ends the loop; a native folder chooser requested by the page is never open twice at once in one shell, and an open chooser never keeps a quit from finishing. | Orphan servers holding the data dir, a restart loop that never ends or never reports, two servers writing one data dir (the later `store.flush()` overwrites the earlier), the UI talking to a stale or half-started server, a quit that hangs, two folder choosers stacked on one window. | TLA+ with TLC: the risk is the order of goroutine, process and signal events, which tests reach by luck. |
| `apps/shell/internal/proxy/gate_fuzz_test.go` `FuzzGate` | A request without the `mishu_shell` cookie never reaches Node, for any raw HTTP/1.x request; the cookie never reaches Node; a non-loopback `Host` never reaches Node. The two routes the shell answers itself, `POST /__mishu/pick-folder` (native folder chooser) and `POST /__mishu/restart`, run their action only for exactly that path, only with the cookie, only as POST, only with a loopback `Host` and a loopback or absent `Origin`, never twice for one request, and never also reach Node. | Any local web page or process could drive the agents, open a chooser over the window, or restart the server. | Go native fuzzing on the real `proxy.New` handler behind a real `http.Server`; the hop to the Node stand-in is real TCP. It runs the code itself, so it needs no hand model. |

## Run

```bash
npm run verify:formal:shell          # FUZZTIME=2m npm run verify:formal:shell for a longer fuzz
```

`scripts/run.sh` prints one `PASS` or `FAIL` line per check and writes every tool output to `<main checkout>/.work/verify-evidence/formal-shell/<timestamp>/`. It runs:

1. TLC on `ShellSupervisor.cfg` (2 shells, 1 environment failure, 2 refused starts, about 65 s, 140k distinct states). Must end with `No error has been found`.
1b. TLC on `ShellSupervisorRestart.cfg`: the same model with one requested restart (`MaxRestartRequests = 1`), no crash and one refused start (about 70 s, 108k distinct states). The main config has `MaxRestartRequests = 0`; one config with all budgets explored over 9.8 million states and did not finish.
1c. TLC on `ShellSupervisorPick.cfg`: no crash, refused-start or wait budget (`MaxFailures = 0`, `MaxRefusals = 0`, `MaxWaits = 0`), up to two folder-chooser requests per shell (`MaxPicks = 2`), about 12 s, 59k distinct states. The other two configs have `MaxPicks = 0`, so their state spaces did not grow. `MaxFailures = 1` with one refusal and one wait did not finish in 3 minutes.
2. `scripts/repro-data-dir.sh` (5 attempts, `REPRO_ATTEMPTS` to change; about 20 s): the real shell binary and server, see "Data-dir proof" below. Must show no overlap.
3. `scripts/mutants.ts`: eighteen copies of the model and seven copies of `proxy.go`, each with one code break written in (tables below). Each must be caught. `STALE` means a mutant's anchor text no longer matches the model or `proxy.go`; update the anchor with the code.
4. `go test -race` on the `FuzzGate` seed corpus (it holds a seed for each refusal of the folder and restart routes and for one accepted folder request), then `go test -fuzz` for `FUZZTIME` (default 30 s, about 40k execs/s).

TLC comes from `scripts/verify/formal/tlc.sh` (tla2tools 1.7.4 pinned by sha256, java 21). All six formal skills share that file, so check any change to it with all six `npm run verify:formal:*`. TLC opens an RMI port on every run. `tlc.sh` starts it through `scripts/verify/formal/LoopbackTlc.java`, which binds that port to 127.0.0.1, and a watcher (`scripts/verify/loopback.ts tree <pid>`, every 0.5 s) stops the run with exit 3 when any listener of the TLC process is wider than loopback.

## Reading a failure

- TLC: read every TLC result with the pstack `/statechart` skill. It turns the trace into the shortest path in plain words. Then tell the path in code words, one action per line, using the coverage table: for example `ShellKilled(s1)` is "the shell gets SIGKILL; the kernel drops its flock and closes its lifeline write ends".
- Real bug or modeling error. Take each step of the trace and open the function the coverage table names. If the code really allows that step in that state, it is a real bug: report it, keep the property, do not change product code unless asked. If the code cannot take that step (a guard the model lacks, two steps the code does atomically), it is a modeling error: fix the action so it matches the code, never the property.
- Fuzz: the failing input is saved under `apps/shell/internal/proxy/testdata/fuzz/FuzzGate/`. Rerun it with `cd apps/shell && go test -run 'FuzzGate/<id>' ./internal/proxy`. The message says which promise broke and quotes the raw request. A real break is in `gate.ServeHTTP`, `matches`, `enter`, `loopbackHost` or `rewrite`. Delete the saved input once the bug is fixed and a regression test exists, or commit it as a seed.

## Coverage record

Sync commit: `769ba01`. The model and the fuzz harness were checked against the code at this commit. Run `git diff <sync>..HEAD -- apps/shell/main.go apps/shell/app.go apps/shell/watchdog.go apps/shell/shellui.go apps/shell/startfailure.go apps/shell/folderdialog.go apps/shell/internal apps/server/src/main.ts apps/server/src/server.ts apps/server/src/data-dir-lock.ts`. If it shows changes to the functions below, recheck each changed function against its actions, update the model, rerun, and only then move the sync commit forward. For drift built up across many commits, use the pstack `/maintain-formal-verification-skill` skill.

| Model action | Code |
|---|---|
| `ShellAcquiresLock`, `ShellRefused` | `main.go` `startFront` (`lock.Acquire` then `f.sup.Start`), `run` (exit 3 on `lock.ErrHeld`); `internal/lock/lock.go` `Acquire` |
| `ShellQuits` | `main.go` `run` signal wait (headless); in window mode `app.go` `runWindow` hands the signal to `quitGate.Force` (which calls `app.Quit`) and arms `watchdog.go` `armQuitWatchdog`, and `OnShutdown` calls `f.shutdown`. When `Quit` cannot finish (a GTK dialog runs a nested main loop), the watchdog calls `f.shutdown()` itself after 3 s and then `os.Exit(0)`. Both callers reach the same `shutdown` behind its `sync.Once`, and `Do` makes the second caller wait for the first, so the lock is released before the process exits on either route. The model keeps `ShellQuits` abstract on who calls `shutdown`, so it describes both routes unchanged; the 3 s delay and the exit are covered by `watchdog_test.go`, not by TLC. The quit question the gate opens when sessions are busy is not modeled (only the folder chooser is). `shellui.go` `quitGate.ShouldQuit` lets a quit through when forced, when `f.serverURL()` has no server (`errNoServer`) or when no session is busy; then `main.go` `shutdown` up to `f.sup.Stop()` calling `s.cancel()`; `shutdown` ends the HTTP server with `Shutdown` under a 2 s deadline and then `Close`, so a handler that waits for an open chooser does not hold the quit |
| `ShellPicks` | `internal/proxy/proxy.go` `gate.requestPick`: the route answers in the shell, so it needs no Node. `g.picking.TryLock()` either takes the chooser slot (the chooser opens, `app.go` `wailsDialog.ChooseFolder` through `folderdialog.go` `folderPicker`) or answers 409 and opens nothing. Which headers the request must carry is the cookie gate's job, covered by `FuzzGate`, not the model |
| `UserAnswersDialog` | `PromptForSingleSelection` returns (the user chose, cancelled, or the panel failed), `requestPick` returns and `defer g.picking.Unlock()` frees the slot |
| `ShellReleasesLock` | `main.go` `shutdown`: `<-s.done` returned, `os.Remove(stateFile)`, `f.lock.Release()`; `lock.go` `Release`; the process exit then takes an open chooser with it (the model closes `dialog` here and in `ShellKilled`) |
| `ShellKilled` | SIGKILL of the shell: kernel drops the flock and closes the `parentLifeWrite` pipe ends |
| `LoopChecksCtx`, `AfterRunChecksCtx`, `RestartDelayOver`, `DelayCancelled`, `UnsetCurrent` | `internal/supervisor/supervisor.go` `loop` |
| `ShellRestarts` | the restart route: `internal/proxy/proxy.go` `gate.requestRestart` calls `main.go` `f.sup.Restart(...)`, which sets `pending` and cancels the run's own context (`s.cancelRun`) while the supervisor is in `runOnce`'s two selects |
| `RestartContinues` | `loop`: `restarted := runCtx.Err() != nil` is true while `ctx.Err() == nil`, so nothing is counted, there is no delay and the loop goes on. `CancelTerminates` and `ProbeCancelled` also fire for that context. Which mode the next start gets (`plan`, `MISHU_SAFE_MODE`, the start-crash count) is not modeled: the Go tests and `verify-mishu-shell start-crash` cover it |
| `CrashCounted` | `loop`, the `else` branch: `s.restarts++` and the `server exited, restarting` log, reset of the `refusalStreak` run |
| `RefusalWaits`, `BackoffOver`, `BackoffCancelled` | `loop`, the `errors.Is(err, ErrDataDirLocked)` branch: `refusalStreak.next` returns the backoff or the give-up error, the first refusal logs `waiting for the previous server to release the data dir`, then the `select` on `time.After(delay)` |
| `ShellSeesFailure` | `main.go` `run` (headless `select` on `f.sup.GaveUp()`) and `finish`; in window mode `startfailure.go` `announceStartFailure` waits on `f.sup.GaveUp()` and shows the `Mishu could not start` dialog, whose Quit button calls `quitGate.Force` (`shellui.go`), started by `go announceStartFailure(...)` in `app.go` `runWindow`: the shell shuts down and exits 1 |
| `StartNode` | `runOnce`: `freePort`, `os.Pipe`, `cmd.Start` with `Setpgid` and `ExtraFiles`, the `cmd.Wait` and `waitReady` goroutines |
| `ExitedBeforeReady`, `SawReady`, `NotReadyTerminates` | `runOnce` first `select`; `ExitedBeforeReady` returns `ErrDataDirLocked` when `exitCode(waitErr) == ExitDataDirLocked`, which is what `NodeRefused` leaves behind |
| `SetCurrent` | `runOnce` `s.set(&Instance{...})`, read by the proxy `Target` in `main.go` `startFront` |
| `ExitedWhileServing`, `CancelTerminates` | `runOnce` second `select` |
| `TermGraceOver`, `SigkillGroup` | `terminate`, `killGroup` |
| `RunOnceReturns` | `runOnce` `defer parentLifeWrite.Close()` |
| `WaitReaps` | the `cmd.Wait` goroutine in `runOnce`, `close(exited)` |
| `ProbeAnswered`, `ProbeCancelled`, `ProbeTimesOut` | `waitReady` |
| `NodeTakesLock`, `NodeRefused` | `server.ts` `createMishuServer` calling `data-dir-lock.ts` `acquireDataDirLock` before `startServer` opens the store: `BEGIN EXCLUSIVE` on `<data dir>/server.lock` either succeeds or fails with `SQLITE_BUSY`, which becomes `DataDirLockedError`; `main.ts` exits with code 3 on it (`ExitDataDirLocked` in the supervisor) |
| `NodeListens` | `apps/server/src/main.ts` after `await createMishuServer(config)`: SIGTERM handler and lifeline `Socket` installed |
| `NodeSeesLifelineEOF`, `NodeFinishesClose` | `main.ts` `onShellGone` and the SIGTERM handler (`server.close()`, `process.exit(0)`) |
| `NodeCrashes` | environment: `kill -9` of Node, a crash, a failed bind |

The lock is held by a node in state `locked`, `ready` or `closing`, so it is released by every way a Node dies. That mirrors the kernel dropping the byte-range lock with the process. `server.close()` releases it after `sessions.close()`, which runs after `pluginManager.dispose()` and flushes the session store last.

`FuzzGate` covers `internal/proxy/proxy.go` `New`, `WithFolderPicker`, `gate.ServeHTTP`, `requestPick`, `requestRestart`, `matches`, `loopbackHost`, `loopbackOrigin`, `enter`, `rewrite` and Go's own `net/http` request parsing in front of them. It passes a counting chooser and a counting restart to `New`, so it sees whether a request ran the action, not only whether it reached Node. The model leaves the chooser's own dialog (`wailsDialog.ChooseFolder`, the panel, `startFolder`) out; `folderdialog_test.go` covers `startFolder` and `folderPicker`. The native panel is checked by `verify-mishu-shell` `dialog`.

### Mutants (`scripts/mutants.ts`)

Model mutants run under the config that fits them: `ShellSupervisorRestart.cfg` budgets for the restart ones, `ShellSupervisorPick.cfg` budgets for the chooser ones, the main budgets for the rest.

| Mutant | Code break it mirrors | Property that catches it |
|---|---|---|
| `set-before-ready` | `runOnce` calls `s.set` before the first select | `ProxyTargetsReadyNode` |
| `no-lifeline` | `runOnce` drops `cmd.ExtraFiles` | `NoNodeOutlivesShell` |
| `terminate-without-sigkill` | `terminate` skips the SIGKILL | `QuitLeavesNoNode` |
| `release-before-stop` | `shutdown` releases the lock before `sup.Stop` returns | `OneSupervisor` |
| `acquire-ignores-flock` | `lock.Acquire` treats `EWOULDBLOCK` as success | `OneSupervisor` |
| `restart-without-terminate` | `runOnce` returns on a readiness error without `terminate` | `OneNodePerShell` |
| `no-server-lock` | `createMishuServer` does not call `acquireDataDirLock` | `OneServerPerDataDir` |
| `no-restart` | `loop` returns after the first crash | `RestartAfterDeath` |
| `locked-exit-counted-as-crash` | `runOnce` returns the generic exit error for exit code 3, so `loop` counts a restart and logs a crash | `RefusalsAreNotCrashes` |
| `wait-unbounded` | `refusalStreak.next` never returns the give-up error | `WaitIsBounded` |
| `give-up-silent` | `run` ignores `sup.GaveUp()` and `runWindow` does not start `announceStartFailure` | `GiveUpIsSurfaced` |
| `backoff-never-ends` | `loop` waits on a backoff timer that never fires | `RetryAfterRefusal` |
| `done-never-closed` | `Start` drops `defer close(s.done)` | `QuitFinishes` |
| `second-dialog-while-open` | `requestPick` drops the `g.picking.TryLock()` guard, so a second request opens a second chooser (run under `ShellSupervisorPick.cfg`) | `OneDialogPerShell` |
| `quit-waits-for-dialog` | `shutdown` waits for the open chooser: `Shutdown` with no deadline and no `Close` after it (run under `ShellSupervisorPick.cfg`) | `QuitFinishes` |

Gate mutants copy `internal/proxy` into `.scratch/formal-shell/go-mutants/<name>/` with one edit to `proxy.go` and run Go tests there.

| Mutant | Code break | Caught by |
|---|---|---|
| `pick-without-cookie` | `ServeHTTP` answers `PickPath` before the cookie check | `FuzzGate` seed: a request without the cookie ran the folder dialog |
| `pick-any-method` | `requestPick` drops the POST-only check | `FuzzGate` seed: a GET ran the folder dialog |
| `pick-foreign-origin` | `requestPick` drops the loopback `Origin` check | `FuzzGate` seed: a foreign `Origin` ran the dialog |
| `pick-forwarded-to-node` | `ServeHTTP` does not route `PickPath` to the shell | `FuzzGate` seed: a request for the folder route reached Node |
| `pick-prefix-match` | `ServeHTTP` routes every path that starts with `PickPath` | `FuzzGate` seed: another path ran the dialog |
| `pick-runs-twice` | `requestPick` calls the chooser twice | `FuzzGate` seed: one request ran the dialog 2 times |
| `pick-no-lock` | `requestPick` drops `g.picking.TryLock()` | `TestPickRouteOpensOnlyOneChooserAtATime` (the real code's twin of `second-dialog-while-open`) |
| `restart-counted-as-crash` | `loop` increments `s.restarts` for a requested restart (run under `ShellSupervisorRestart.cfg`) | `RequestedRestartsAreNotCrashes` |
| `restart-ends-loop` | `loop` returns after a requested restart, as it does for a quit | `RestartReplacesNode` |
| `restart-leaves-server-running` | `Restart` does not cancel the run's context, so `terminate` never runs | `RestartReplacesNode` |

When you change a covered function on purpose, change the matching action, then add or update a mutant that writes the old bug back in, so each property is still seen failing.

## Bounds and assumptions

- Two shells on one data dir, each launched once; at most `MaxFailures = 1` environment failure (a Node crash or a readiness timeout) and `MaxRefusals = 2` refused starts of a Node whose shell is alive in the whole run. A refused start is not a failure and has its own budget. `MaxWaits = 1`: the supervisor waits out one refusal in a row and gives up on the second, so the model reaches the backoff and the give-up. The code's bound is 60 s of refusals, which the model cannot count, so it counts refusals. Each shell can start at most 4 Node children. `MaxFailures = 2` with these refusal bounds took over 10 minutes, so crashes beyond one are covered by the Go tests, not by the model.
- `ShellSupervisorRestart.cfg` adds one requested restart per run of the model (`MaxRestartRequests = 1`) and drops the crash budget to 0 and the refusals to 1, so the restart meets a refused start and a wait but not a crash. A restart can be requested while the supervisor waits for readiness or serves, and not during the delay or back-off: skipping a delay is the same as the timer firing early, which the model already allows.
- `ShellSupervisorPick.cfg` has two shells, up to two chooser requests per shell and no crash, refusal or wait budget, so the chooser meets the second shell's refused lock, a quit, a kill and a Node start, but no Node crash or refused start. A chooser request is accepted while the shell is `running`; a request that arrives during `stopping` is not modeled (it cannot open a second chooser because the slot is shared, and the process is about to exit).
- A1: after `killGroup(pgid, SIGKILL)` returns, the Node group is dead. The code waits `TermGrace` (3 s) and then returns whether or not `exited` closed; the model does not cover a process that survives SIGKILL for 3 s (a hung disk read).
- Weak fairness on every code step and on Node startup and close. Crashes, readiness timeouts, quits and kills are never forced.
- Ports are not modeled: `freePort` closes its listener before Node binds, and `waitReady` does not check that the answer came from its own child.
- Not covered: ACP agent processes that Node starts in their own process groups, the Wails window, its visibility and full screen state (`mainwindow.go`, `verify.go`), the title bar double click and its zoom state (`titlebar.go`, `doubleclick_darwin.go`; Go tests and `verify-mishu-shell` `zoom`), the tray, `sessions.Busy` and the quit dialog text, `writeState`. The `quitGate` and `announceStartFailure` paths that the table names are covered only as far as they reach `f.shutdown` and `f.sup.Stop()`.

## Data-dir proof on the real binary

`scripts/repro-data-dir.sh [attempts]` builds the shell, seeds a data dir with `SESSIONS` (default 2000) session files so that `createMishuServer` takes about a second, launches shell A headless with the fake agent, sends it SIGKILL after `KILL_AFTER` (0.1 s), launches shell B on a copy of the same data dir, and checks whether server A and a server of shell B were ever both alive after both had printed `Mishu server listening`. It then waits for shell B to serve once A has gone. It exits 1 on any overlap or on a shell B that never serves. With `data-dir-lock.ts` server B logs `another Mishu server is already using <dir>` and exits 3, and the supervisor of shell B logs `waiting for the previous server to release the data dir` once and retries with a backoff until A has closed. The script also fails when shell B's `shell.log` has a `server exited, restarting` line, or more than one waiting line (restart churn). The script stops every process it starts.

## Updating this skill

Keep every name in the model the same as in the code. Add a property only with a mutant that makes it fail. Do not weaken a property or remove an action to make a run pass. Report a counterexample that the code really allows as a finding.
