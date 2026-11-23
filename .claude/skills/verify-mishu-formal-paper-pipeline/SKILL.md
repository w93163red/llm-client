---
name: verify-mishu-formal-paper-pipeline
description: Model-check the paper-run driver of plugins/paper-pipeline with TLA+ and TLC, and property-check the real driver with fast-check. A step key never has two working sessions and never more than two plus the user's retries; a session cut by a restart counts as one attempt; a restart, or the plugin disabled and enabled again, never starts a key twice; the stalled gate opens exactly at the second ended attempt; every run reaches done or a gate, also across a back edge (a new pass with new keys). The check also records findings that the current driver breaks. Use after any change to plugins/paper-pipeline/src/driver.ts, to the part of service.ts that kicks, answers or stops a run, to view.ts roleState, to upstream.ts SESSION_KEY or the next schema, to the plugin's apply and teardown in index.ts, or to Comms.askAgent and the delegation end in plugins/agent-comms/src/comms.ts.
---

# Verify the Mishu paper-run driver formally

`plugins/paper-pipeline/src/driver.ts` starts one agent session per step of a paper run and must not start a step twice, however often it is kicked, the server dies or the plugin is switched. A TLA+ model of the driver, `scripts/verify/formal/paper/PaperDriver.tla`, lets TLC try every order of its steps within the bounds below. A fast-check property, `driver.prop.ts`, runs the same promises on the real driver, fake agent and `FakeUpstream`. A pass covers the model, the property and the bounds, not all of Mishu.

## Run

```sh
npm run verify:formal:paper-pipeline
npm run verify:formal:paper-pipeline -- PaperDriverGated   # one TLC config
npm run verify:formal:paper-pipeline -- driver             # only the property, about 20 s
```

The runner `scripts/verify/formal/paper/run.sh` checks each rule in its own TLC run through `scripts/verify/formal/tlc.sh` (tla2tools 1.7.4 pinned by sha256, cached in `~/.cache/mishu-formal`, Java 21). It compares each verdict with `expected.txt` (lines `spec cfg rule verdict`) and, for the real driver, with `expected-props.txt` (lines `file verdict`). The whole run takes about 2 minutes. The longest TLC lines are the four `PaperDriverGated` rules, about 2.6 million states each, and `PaperDriverLive`, about 1 million.

- Exit 0. Every verdict matches. Lines recorded as `breaks` are findings, see below.
- Exit 1. A line is marked `MISMATCH`. Either a rule that held now breaks (a new bug or a model that no longer fits the code), or a finding now holds (the code was fixed: change its line to `holds`, see "When the code changes").
- Exit 2. TLC did not finish. The log path is printed.
- `MISHU_FORMAL_RUNS` (default 16) sets the property's case count and `MISHU_FORMAL_SEED` replays one. Each case boots the stack up to ten times.

Output goes to `.scratch/formal-paper/run-<time>/` (gitignored), or to `--out DIR`.

## The promises

| Rule | In TLA+ | In the property | The promise, in one sentence | The harm if it breaks |
|---|---|---|---|---|
| OneWorkingPerKey | `PaperDriverGated` | `driver.prop`: each session of a key ended before the next one was created | No step key has two sessions that work at once, however the run is kicked, restarted, or the plugin disabled and enabled. | Two agents write one artifact and bill twice. |
| AttemptsBounded | `PaperDriverGated` | `driver.prop`: sessions per key against `runs.json` retries | No key gets more than 2 sessions plus the user's retries; a session cut by a restart is one of the 2. | A step that cannot succeed loops through restarts without ever asking the user. |
| GateAtSecondAttempt | `PaperDriverGated` | `driver.prop`: when a `stalled` gate is open, its key has exactly 2 plus retries sessions, all ended | The stalled gate opens exactly when the second attempt has ended, and again after each retry. | The user is asked too early, or never. |
| NothingStranded | `PaperDriverGated` | (covered by RunSettles) | A driver that is idle, and has nothing waiting, has for each step of its last `next` a session it watches or a gate. | A run waits for a session nobody watches. |
| RunSettles | `PaperDriverLive` (with the back edge) | `driver.prop`: the run is `finished` or has a gate within 20 s after everything is released | Every run reaches done or a gate, across restarts, disable and enable, and a back edge. The model counts a behavior as settled when it is held at the session bound. | The run shows `working` forever. |
| NoSessionForADoneStep | `PaperDriverGated` | `finding-stale-next.prop` | No session starts for a step whose artifact is already on disk. Not promised by the design; checked as a finding. | A role runs again and may overwrite a good artifact. |

OneWorkingPerKey and AttemptsBounded also run on `PaperDriver`, which is the code as it is (see finding 1).

## Findings

The current driver (d1c6556) breaks three checks. The first is a latent hazard, not a path a user has. They are recorded as `breaks` in `expected.txt` and `expected-props.txt`, and each has a run on the real driver.

1. **`Driver.kick` is not held back by `start()`** (`PaperDriver` OneWorkingPerKey and AttemptsBounded, `finding-enable-kick.prop`). `Driver.start` waits for `previous.settled()` before it kicks, but `kick` itself starts a tick at once, and `PaperRuns` provides the driver before `start` finishes. The host stops waiting for a teardown after 5 s (`applyTimeoutMs`), so enable can come while the disabled driver still awaits `comms.askAgent` for a step. Path: a tick of the old driver has called `askAgent` for the reviewer and the child does not exist yet; the plugin is disabled (the teardown times out) and enabled; something calls `driver.kick` for the run; the new driver ticks, finds no child for the key and calls `askAgent` too; both create their session. The property file proves that the same sequence without that kick keeps one session. **No route of today's service makes that kick**: `answer` needs a gate and a new driver has none until a tick opens one, `stop`'s tick returns at once for a stopped run, `create` kicks its own new run. So this is a latent hazard of the public method, not a path a user has. `PaperDriverGated` has every kick wait for `start` and holds: that is today's service. The fix, if wanted, is a `kick` that waits for `start`'s settle.
2. **A stale `next` starts a finished step again** (`NoSessionForADoneStep`, `finding-stale-next.prop`). `next` reads the run files while it runs, and a tick acts on its answer after the awaits of `askAgent` for earlier items. A session of the step can finish between: `#ensure` then finds it ended, counts 1 attempt, and starts a second session for a step whose artifact is on disk. Path: the drafter works; a kick (any session end, a user kick) starts a tick whose `next` read the files before the drafter wrote `main.pdf`; the drafter writes and ends; the tick calls `askAgent` for the drafter again. Two parallel coder tasks that finish within one `next` call do the same.
3. **A tick that throws leaves no gate** (`finding-ask-throws.prop`). `#spawn` rethrows an error that is not a `SessionError` (for example `sessions.create` failing with ENOSPC). `#ensure` does not catch it, `#drain` logs it and stops, and `ticker.state` keeps its old value, so the run shows `working` with no gate and nothing kicks it again. The model leaves this out.
4. (Observation, not a failure.) The `again` flag of `kick` does not matter for any promise. With a kick during a tick lost, `RunSettles` still holds, because a stale tick or the next session end kicks again. It is a latency choice. That is why no break guards it.

## Model scope

`PaperDriver.tla` models one run and the Driver instances of the plugin. Each `await` of `#drain`, `#tick`, `#ensure`, `Comms.askAgent` and `Driver.start` is a step of its own; the code between two awaits is one step. A step may be followed by any other: another Driver's step, a session's step, a kick or a stalled answer, a SIGKILL, or the plugin's disable.

- `art`, `ss`, `retries` are on disk: the artifacts that `next` reads, the run session's keyed children with their phase (`created`, `running`, `ended`), and `RunRecord.retries`.
- `inst` holds a record per Driver instance (`live`, `disposed`, `prev`, `starting`, `pc`, `again`, the snapshot of `next`, the loop index, the gates, the watched sessions). A SIGKILL drops every instance, ends every session that works (agent comms settles it before the plugin starts), and boots one new instance with no predecessor. A disable marks the current instance `disposed`, and an enable boots a new instance whose `start` waits for the old one.
- `next` is a function of `art`: `a`, then `b` and `c` together, then, with `Back`, `d` of a second pass. A session writes nothing, a valid artifact or a broken one last, and a broken one makes `next` answer `invalid` for the key `<key>~1`.
- A session may fail to take its prompt (`AskFails`): its delegation ends, the driver opens a `problem` gate.

Bounds and assumptions:

- `PaperDriverGated` and `PaperDriver`: at most `MaxSess = 4` sessions, `MaxRetry = 1`, `MaxRestarts = 1`, one disable and enable, `MaxUser = 2` user actions (a kick, or a stalled answer which kicks), no back edge. About 2.6 million states for each held rule.
- `PaperDriverLive`: the same but `MaxUser = 1` and `Back = TRUE` (a, b, c and d, no room for a failed attempt). Strong fairness is not assumed; weak fairness holds for every step except the SIGKILL, the disable and the user. About 1 million states.
- `KickBeforeStart = TRUE` (`PaperDriver`) lets any caller of `Driver.kick` kick before `start` finishes: the Driver on its own. `FALSE` (`PaperDriverGated`) makes every kick wait for `start` to finish, which is today's service (finding 1). The other rules are checked in that scope, because finding 1 would otherwise stop them first.
- The agent eventually ends its turn. `agent-comms` settles each cut child before the plugin starts.
- A session removed by the user (`onSessionRemoved`), `stop`, the `input-changed` and `budget` gates, `ask_authors` and a throwing tick are not in the model.

## The property

`driver.prop.ts` drives the real driver through `plugins/paper-pipeline/test/helpers.ts` (`newWorld`, `boot`, `shutDown`, `startRun`) with `BackEdgeUpstream`, which is `FakeUpstream` plus a second pass (`p1/draft/r0/drafter`, cause `ablation-refine`) after the review accepts, and plus the latency of the python `next`. A case is a scenario and a script:

- scenario: `skip` and `broken` attempts by session key, up to three session keys held until released, one or two code tasks, optionally a `new_data` task (an `ask_authors` gate), the latency of `askAgent` (0, 25 or 70 ms, applied by wrapping `comms.askAgent`) and of `next` (0, 30 or 90 ms);
- script: 2 to 9 of kick (1 to 4 at once), restart (`shutDown`, then `boot`; with `kill`, the turn end that the shutdown wrote is removed, so the session looks cut by a SIGKILL), disable and enable (also while an `askAgent` is in flight), release a held key, answer the first open gate, wait.

After each step it checks OneWorkingPerKey and AttemptsBounded on the run session's children. At the end it releases every hold and runs the run to `finished`, answering each gate: after each wait the run must be `finished` or have a gate (RunSettles), and each `stalled` gate must have exactly 2 plus retries ended sessions (GateAtSecondAttempt). A working session is one that has neither `delegation.endedAt` nor a turn end after its task; the check reads the times of those two events, not `hasEnded`, so a break of `hasEnded` cannot hide.

`REGRESSIONS` in `driver.prop.ts` are scripts that run before the random cases. Each one catches a break of the real driver that the random scripts missed in a short run: three SIGKILL restarts of a held drafter (cut sessions are attempts), two disable and enable calls with a reviewer `askAgent` in flight, kicks during a slow `askAgent`, and parallel code tasks with an answer and a restart. A failing case prints `seed`; replay it with `MISHU_FORMAL_SEED=<seed> npm run verify:formal:paper-pipeline -- driver`.

A graceful `shutDown` waits for the driver's work and lets the runtime write a turn end, so it is a weaker restart than a SIGKILL. The model covers a kill in the middle of `askAgent`; the property reaches only kills after `askAgent` returned.

## Breaks

```sh
node .claude/skills/verify-mishu-formal-paper-pipeline/scripts/breaks.ts [word...]
```

It runs the shared runner `scripts/verify/breaks.ts`: one hand break at a time to the real code or the model, then the property or the single TLC rule that guards it, restore in `finally`, and `RED`, `GREEN` or `MISSING`. It holds `.scratch/breaks.lock` and refuses to start while `git diff` shows changes in a file it breaks, so commit first. A word filters by name or guard. The table is eight breaks of `driver.ts` (a start although one works, a disposed driver not waited for, one attempt more, a cut session that is not an attempt, the gate at the first attempt, a second tick per kick, no kick when a watched session ends, `endedAt` ignored) and seven of the model. All 15 are RED at d1c6556. There is no model break of the tick serialization: the model has one `pc` per instance, so only the property carries it. Run `git status` afterwards.

## Read a result

Read every TLC result with the pstack `/statechart` skill. Give it the spec and a config that lists the rule. When a rule breaks, it prints the shortest path to the break in plain words. When a rule holds, it draws how the driver moves between states. Keep its output under `.scratch/`. If it cannot install TLC itself, point it at the jar that `tlc.sh` caches.

Tell a real bug from a modeling error like this. Replay the path step by step against the code with the coverage table below.

- An `await` of the code is a step boundary; the code between two awaits is one step.
- If a step cannot happen in the code, the model is wrong. Fix the model and say what was wrong.
- If every step can happen, it is a bug. Prove it on the real driver with a test that drives the helpers (`finding-stale-next.prop.ts` and `finding-enable-kick.prop.ts` are examples that hold the order with a held `next` or a slowed `comms.askAgent`). Run it from `scripts/verify/formal/paper/`, name it `zz-*.prop.ts`, and delete it afterwards.

## When the code changes

1. Find the covered code your change touches in the table below. If it touches none of it, run `run.sh` once and stop.
2. Edit the model so each action again matches its function. Keep the step boundaries.
3. Run `run.sh`.
   - A change that fixes a finding turns its line into a MISMATCH. Change it to `holds`, and when the fix is a kick that waits for `start`, also make `PaperDriver.cfg` hold or fold it into `PaperDriverGated.cfg`.
   - A new break is a bug until a replay shows the model is wrong.
   - Never weaken a rule or a bound to make it pass.
4. Show that the changed part can still fail: break the new code by hand once, mirror the break in the model, see both go RED. Add the pair to `scripts/breaks.ts`.
5. Update the coverage table and the sync commit. Move the sync commit only after you have confirmed that the model describes the code at the new commit.

For drift that built up across commits made without this skill, use `/maintain-formal-verification-skill`.

## Coverage

Sync commit: d1c6556 ("Drive the research-pipeline/1 contract: session keys, prompts as given, roles and stages from describe"). The model describes `plugins/paper-pipeline/src/driver.ts`, the kicks of `service.ts`, the run view's use of `hasEnded` in `view.ts`, `upstream.ts`' step schema, `index.ts`' apply and teardown, and `Comms.askAgent` in `plugins/agent-comms/src/comms.ts` at that commit.

Files: `plugins/paper-pipeline/src/driver.ts`, `service.ts`, `view.ts`, `upstream.ts`, `index.ts`, `plugins/agent-comms/src/comms.ts` (`askAgent`, `#startAssigned`, `#spawn`, `#settleRestarted`, `#settleDelegation`), `packages/plugin-host/src/host.ts` (the 5 s teardown bound).

| Model | Code |
|---|---|
| `Plan`, `Group` (what `next` answers), `art` | `upstream.ts` `NextStep`, `SESSION_KEY`; the run files `next` reads; `test/fake-upstream.ts` for the property |
| `KickRec` | `Driver.kick`, `#ticker`, `#drain`, `#takeAgain`: a disposed driver ignores it; an idle one drains at once; a busy one sets `again` |
| `NextReads`, `NextReturns` | `Driver.#tick` around `await this.#deps.upstream.next(...)`; its `switch` builds `work` (`invalid` artifact: key `retryKey`, `<key>~<hash>`); `#drain`'s loop afterwards (`onChange`, `#takeAgain`) |
| `Scan` | the `for (const item of work)` loop of `#tick` with `if (this.#disposed) break`, and `#ensure` up to its `await comms.askAgent`: `keyedChildren`, `hasEnded`, `#watch`, `ATTEMPTS_BEFORE_STALLED + retries`, the `stalled` gate |
| `AskCreates` | `Comms.askAgent`, `#startAssigned`, `#spawn` up to `await this.#sessions.create` returning the child with its `delegation` |
| `AskPrompts` | `#spawn` after `await this.#sessions.prompt`, then `#ensure`'s `sessions.rename` and `#watch` (a no-op once disposed) |
| `AskFails` | `#spawn`'s `catch`: `endDelegation` of the created child, `refused`; `#ensure`'s `problem` gate |
| `SessionWrites`, `SessionEnds` | the role's last file write; the idle turn end that `taskEnded` reads, and `#watch`'s `check` (unwatch, `kick`) |
| `ServerRestarts` | a SIGKILL, then `Comms.#settleRestarted` and `#settleDelegation` (`endDelegation` stamps `endedAt` on every closed child), then the plugin's `apply` |
| `StartDescribed`, `StartRuns`, `PreviousSettled` | `PaperRuns.start` (`describe`, then `driver.start`), `Driver.start` (`await this.#previous?.settled()`, `kick` for every run), `Driver.settled`, `#track` |
| `Disable`, `Enable` | `PluginHost.disable` and `enable`: the teardown `service.dispose()` (`#disposed`, `#unwatch`, `settled`) bounded by `applyTimeoutMs`; `paperPipeline`'s `previous` and `PaperRuns.open({ previous })` |
| `UserKicks`, `AnswerStalled` | any caller of `Driver.kick`: `PaperRuns.create`, `stop`, `answer` (`registry.update` of `retries`, then `kick`) |

## Not covered

The run view and its states; the budget, `input-changed`, `ask_authors` gates and `stop` in the model (the property covers `ask_authors`); a session deleted by the user; the python `pipeline.py` itself (`next` is a function of the artifacts); what a role writes; the loss of a `retries` write to a crash between `registry.update` and its file write; a SIGKILL inside `Comms.askAgent` in the property; more than one run (ticks of different runs share nothing); fsync.
