---
name: verify-mishu-formal-shell
description: Use after any change to the Mishu shell's supervisor, single-instance lock, shutdown order, cookie gate or the server's lifeline (apps/shell/main.go, apps/shell/internal/{supervisor,lock,proxy}, apps/server/src/main.ts startup and signal code). Model-checks every interleaving of shells, the supervisor goroutine and Node children with TLA+ (TLC), and fuzzes the real cookie gate with Go native fuzzing. One command, about 2 minutes.
---

# Formal verification of the Mishu shell

Two checks, two tools.

| Check | Promise | Harm if broken | Tool |
|---|---|---|---|
| `model/ShellSupervisor.tla` | At most one Node child per shell; a shell's proxy forwards only to its newest Node after `waitReady` saw it answer; a dead Node is restarted; a quit leaves no Node; no Node outlives its shell, even after `kill -9` of the shell; two shells never both run a supervisor. | Orphan servers holding the data dir, the UI talking to a stale or half-started server, a quit that hangs. | TLA+ with TLC: the risk is the order of goroutine, process and signal events, which tests reach by luck. |
| `apps/shell/internal/proxy/gate_fuzz_test.go` `FuzzGate` | A request without the `mishu_shell` cookie never reaches Node, for any raw HTTP/1.x request; the cookie never reaches Node; a non-loopback `Host` never reaches Node. | Any local web page or process could drive the agents. | Go native fuzzing on the real `proxy.New` handler behind a real `http.Server`; the hop to the Node stand-in is real TCP. It runs the code itself, so it needs no hand model. |

## Run

```bash
npm run verify:formal:shell          # FUZZTIME=2m npm run verify:formal:shell for a longer fuzz
```

`scripts/run.sh` prints one `PASS` or `FAIL` line per check and writes every tool output to `<main checkout>/.work/verify-evidence/formal-shell/<timestamp>/`. It runs:

1. TLC on `ShellSupervisor.cfg` (2 shells, 2 environment failures, about 60 s, 314k states). Must end with `No error has been found`.
2. TLC on `ShellSupervisorDataDir.cfg`. Must still violate `OneNodePerDataDir`; that is finding F1 below. When F1 is fixed, this line fails on purpose: move F1 to the fixed list, put `OneNodePerDataDir` into `ShellSupervisor.cfg` and delete the second config.
3. `scripts/mutants.ts`: eight copies of the model, each with one code break written in (table below). Each must be caught. `STALE` means a mutant's anchor text no longer matches the model; update the anchor with the model.
4. `go test -race` on the `FuzzGate` seed corpus, then `go test -fuzz` for `FUZZTIME` (default 30 s, about 40k execs/s).

TLC comes from `scripts/verify/formal/tlc.sh` (tla2tools 1.7.4 pinned by sha256, java 21). Do not edit that file; five other skills share it.

## Reading a failure

- TLC: read every TLC result with the pstack `/statechart` skill. It turns the trace into the shortest path in plain words. Then tell the path in code words, one action per line, using the coverage table: for example `ShellKilled(s1)` is "the shell gets SIGKILL; the kernel drops its flock and closes its lifeline write ends".
- Real bug or modeling error. Take each step of the trace and open the function the coverage table names. If the code really allows that step in that state, it is a real bug: report it, keep the property, do not change product code unless asked. If the code cannot take that step (a guard the model lacks, two steps the code does atomically), it is a modeling error: fix the action so it matches the code, never the property.
- Fuzz: the failing input is saved under `apps/shell/internal/proxy/testdata/fuzz/FuzzGate/`. Rerun it with `cd apps/shell && go test -run 'FuzzGate/<id>' ./internal/proxy`. The message says which promise broke and quotes the raw request. A real break is in `gate.ServeHTTP`, `matches`, `enter`, `loopbackHost` or `rewrite`. Delete the saved input once the bug is fixed and a regression test exists, or commit it as a seed.

## Coverage record

Sync commit: `SYNC_COMMIT_PLACEHOLDER`. The model and the fuzz harness were checked against the code at this commit. Run `git diff <sync>..HEAD -- apps/shell/main.go apps/shell/app.go apps/shell/internal apps/server/src/main.ts`. If it shows changes to the functions below, recheck each changed function against its actions, update the model, rerun, and only then move the sync commit forward. For drift built up across many commits, use the pstack `/maintain-formal-verification-skill` skill.

| Model action | Code |
|---|---|
| `ShellAcquiresLock`, `ShellRefused` | `main.go` `startFront` (`lock.Acquire` then `f.sup.Start`), `run` (exit 3 on `lock.ErrHeld`); `internal/lock/lock.go` `Acquire` |
| `ShellQuits` | `main.go` `run` signal wait, `app.go` `runWindow` quit paths, `main.go` `shutdown` up to `f.sup.Stop()` calling `s.cancel()` |
| `ShellReleasesLock` | `main.go` `shutdown`: `<-s.done` returned, `os.Remove(stateFile)`, `f.lock.Release()`; `lock.go` `Release` |
| `ShellKilled` | SIGKILL of the shell: kernel drops the flock and closes the `parentLifeWrite` pipe ends |
| `LoopChecksCtx`, `AfterRunChecksCtx`, `RestartDelayOver`, `DelayCancelled`, `UnsetCurrent` | `internal/supervisor/supervisor.go` `loop` |
| `StartNode` | `runOnce`: `freePort`, `os.Pipe`, `cmd.Start` with `Setpgid` and `ExtraFiles`, the `cmd.Wait` and `waitReady` goroutines |
| `ExitedBeforeReady`, `SawReady`, `NotReadyTerminates` | `runOnce` first `select` |
| `SetCurrent` | `runOnce` `s.set(&Instance{...})`, read by the proxy `Target` in `main.go` `startFront` |
| `ExitedWhileServing`, `CancelTerminates` | `runOnce` second `select` |
| `TermGraceOver`, `SigkillGroup` | `terminate`, `killGroup` |
| `RunOnceReturns` | `runOnce` `defer parentLifeWrite.Close()` |
| `WaitReaps` | the `cmd.Wait` goroutine in `runOnce`, `close(exited)` |
| `ProbeAnswered`, `ProbeCancelled`, `ProbeTimesOut` | `waitReady` |
| `NodeListens` | `apps/server/src/main.ts` after `await createMishuServer(config)`: SIGTERM handler and lifeline `Socket` installed |
| `NodeSeesLifelineEOF`, `NodeFinishesClose` | `main.ts` `onShellGone` and the SIGTERM handler (`server.close()`, `process.exit(0)`) |
| `NodeCrashes` | environment: `kill -9` of Node, a crash, a failed bind |

`FuzzGate` covers `internal/proxy/proxy.go` `New`, `gate.ServeHTTP`, `matches`, `loopbackHost`, `enter`, `rewrite` and Go's own `net/http` request parsing in front of them.

### Mutants (`scripts/mutants.ts`)

| Mutant | Code break it mirrors | Property that catches it |
|---|---|---|
| `set-before-ready` | `runOnce` calls `s.set` before the first select | `ProxyTargetsReadyNode` |
| `no-lifeline` | `runOnce` drops `cmd.ExtraFiles` | `NoNodeOutlivesShell` |
| `terminate-without-sigkill` | `terminate` skips the SIGKILL | `QuitLeavesNoNode` |
| `release-before-stop` | `shutdown` releases the lock before `sup.Stop` returns | `OneSupervisor` |
| `acquire-ignores-flock` | `lock.Acquire` treats `EWOULDBLOCK` as success | `OneSupervisor` |
| `restart-without-terminate` | `runOnce` returns on a readiness error without `terminate` | `OneNodePerShell` |
| `no-restart` | `loop` returns after one `runOnce` | `RestartAfterDeath` |
| `done-never-closed` | `Start` drops `defer close(s.done)` | `QuitFinishes` |

When you change a covered function on purpose, change the matching action, then add or update a mutant that writes the old bug back in, so each property is still seen failing.

## Bounds and assumptions

- Two shells on one data dir, each launched once; at most `MaxFailures = 2` environment failures (Node crashes plus readiness timeouts) in the whole run. Each shell can start at most 3 Node children.
- A1: after `killGroup(pgid, SIGKILL)` returns, the Node group is dead. The code waits `TermGrace` (3 s) and then returns whether or not `exited` closed; the model does not cover a process that survives SIGKILL for 3 s (a hung disk read).
- Weak fairness on every code step and on Node startup and close. Crashes, readiness timeouts, quits and kills are never forced.
- Ports are not modeled: `freePort` closes its listener before Node binds, and `waitReady` does not check that the answer came from its own child.
- Not covered: ACP agent processes that Node starts in their own process groups, the Wails window and tray, `sessions.Busy` and the quit dialog, `writeState`.

## Findings

F1 (open): two Mishu servers can run on the same data dir. The flock in `lock.Acquire` guards the shell, not the server. Trace, 8 states:

1. Shell A: `startFront` takes the flock; `runOnce` runs `cmd.Start` for Node A.
2. Shell A gets SIGKILL (Force Quit, a crash). The kernel drops A's flock and closes A's lifeline write end.
3. Node A is still inside `await createMishuServer(config)`. It installs its lifeline listener only after that, so it keeps starting. When ready, it sees EOF and closes through `server.close()`, which waits for agents and ends with `sessions.close()` and `store.flush()`.
4. Shell B starts on the same data dir. `lock.Acquire` succeeds, and `runOnce` starts Node B while Node A is still alive.

Real binary: `scripts/repro-data-dir.sh [attempts]` builds the shell, launches shell A headless with the fake agent, sends it SIGKILL after `KILL_AFTER` (0.1 s), launches shell B on the same data dir, and checks that both servers are alive at the same instant. It reproduced the overlap in 3 of 4 attempts. With idle sessions the overlap lasts tens of milliseconds. With a running agent turn it lasts until Node A's `sessions.close()` returns, and Node A's final `store.flush()` can then overwrite what Node B wrote. The script stops every process it starts.

## Updating this skill

Keep every name in the model the same as in the code. Add a property only with a mutant that makes it fail. Do not weaken a property or remove an action to make a run pass. Report a counterexample that the code really allows as a finding.
