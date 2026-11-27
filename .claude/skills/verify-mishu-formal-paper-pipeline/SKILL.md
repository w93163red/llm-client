---
name: verify-mishu-formal-paper-pipeline
description: Model-check the paper-run driver of plugins/paper-pipeline with TLA+ and TLC, and property-check the real driver with fast-check. A step key never has two working sessions and never more than two plus the user's retries; a session cut by a restart counts as one attempt; a restart, or the plugin disabled and enabled again, never starts a key twice; the stalled gate opens exactly at the second ended attempt; every run reaches done or a gate, also across both back edges; each back edge runs at most once and a new pass starts only after a refinement won, with keys of its own. No session starts for a step whose artifact `next` would already accept. Use after any change to plugins/paper-pipeline/src/driver.ts, to the part of service.ts that kicks, answers or stops a run, to view.ts roleState, to upstream.ts SESSION_KEY or the next schema, to the plugin's apply and teardown in index.ts, or to Comms.askAgent and the delegation end in plugins/agent-comms/src/comms.ts.
---

# Verify the Mishu paper-run driver formally

`plugins/paper-pipeline/src/driver.ts` starts one agent session per step of a paper run and must not start a step twice, however often it is kicked, the server dies or the plugin is switched. A TLA+ model of the driver, `scripts/verify/formal/paper/PaperDriver.tla`, lets TLC try every order of its steps within the bounds below. A fast-check property, `driver.prop.ts`, runs the same promises on the real driver, fake agent and `FakeUpstream`. A pass covers the model, the property and the bounds, not all of Mishu.

## Run

```sh
npm run verify:formal:paper-pipeline
npm run verify:formal:paper-pipeline -- PaperDriverBack    # one TLC config
npm run verify:formal:paper-pipeline -- driver             # only the property, about 20 s
```

The runner `scripts/verify/formal/paper/run.sh` checks each rule in its own TLC run through `scripts/verify/formal/tlc.sh` (tla2tools 1.7.4 pinned by sha256, cached in `~/.cache/mishu-formal`, Java 21). It compares each verdict with `expected.txt` (lines `spec cfg rule verdict`) and, for the real driver, with `expected-props.txt` (lines `file verdict`). The whole run takes about 8 minutes on 10 cores. The longest TLC lines are the five `PaperDriver` rules, about 10 million states each; `PaperDriverLive` has about 2.3 million, and the seven `PaperDriverBack` rules and `PaperDriverBackLive` about 1.3 million each.

- Exit 0. Every verdict matches. Today every line is `holds`; a line recorded as `breaks` would be a known finding.
- Exit 1. A line is marked `MISMATCH`. Either a rule that held now breaks (a new bug or a model that no longer fits the code), or a recorded finding now holds (the code was fixed: change its line to `holds`).
- Exit 2. TLC did not finish. The log path is printed.
- `MISHU_FORMAL_RUNS` (default 16) sets the property's case count and `MISHU_FORMAL_SEED` replays one. Each case boots the stack up to ten times.

Output goes to `.scratch/formal-paper/run-<time>/` (gitignored), or to `--out DIR`.

## The promises

| Rule | In TLA+ | In the property | The promise, in one sentence | The harm if it breaks |
|---|---|---|---|---|
| OneWorkingPerKey | `PaperDriver` | `driver.prop`: each session of a key ended before the next one was created | No step key has two sessions that work at once, however the run is kicked, restarted, or the plugin disabled and enabled. | Two agents write one artifact and bill twice. |
| AttemptsBounded | `PaperDriver` | `driver.prop`: sessions per key against `runs.json` retries | No key gets more than 2 sessions plus the user's retries; a session cut by a restart is one of the 2. | A step that cannot succeed loops through restarts without ever asking the user. |
| GateAtSecondAttempt | `PaperDriver` | `driver.prop`: when a `stalled` gate is open, its key has exactly 2 plus retries sessions, all ended | The stalled gate opens exactly when the second attempt has ended, and again after each retry. | The user is asked too early, or never. |
| NothingStranded | `PaperDriver` | (covered by RunSettles) | A driver that is idle, and has nothing waiting, has for each step of its last `next` a session it watches or a gate. | A run waits for a session nobody watches. |
| RunSettles | `PaperDriverLive` (the parallel group), `PaperDriverBackLive` (both back edges) | `driver.prop`: the run is `finished` or has a gate within 20 s after everything is released | Every run reaches done or a gate, across restarts, disable and enable, and both back edges. The model counts a behavior as settled when it is held at the session bound. | The run shows `working` forever. |
| NoSessionForADoneStep | `PaperDriver`, `PaperDriverBack` | `finding-stale-next.prop` | No session starts for a step whose artifact `next` would already accept. | A role runs again and may overwrite a good artifact. |
| EdgeOnce | `PaperDriverBack` | `driver.prop`: the passes end as `start`, `ablation-refine`, `meta-refine` | The refine step of each back edge runs in one pass only. | The Full-set engineer refines the idea again after the budget of one refinement is spent. |
| PassAfterWin | `PaperDriverBack` | (the passes of `driver.prop`) | A session of pass p + 1 starts only after a refinement of pass p won its comparison. | A lost refinement re-runs ablation, drafting and review. |

`finding-enable-kick.prop` (a kick right after an enable while the disabled driver still awaits `askAgent`) and `finding-ask-throws.prop` (a tick that throws opens a `problem` gate) run the fixes of findings 1 and 3 on the real driver.

## Fixed findings

The first run of this check, at d1c6556, found three faults in the driver. Each is fixed in d96379f and kept as a `finding-*.prop.ts` run on the real driver.

1. **A kick did not wait for the previous driver** (`finding-enable-kick.prop`, model `HoldUntilReady`). `Driver.start` waited for `previous.settled()`, but `kick` started a tick at once. The host stops waiting for a teardown after 5 s, so an enable could come while the disabled driver still awaited `comms.askAgent`; a kick then started the same key a second time. No route of the service made that kick, so it was latent. Now `#drain` awaits `#ready` (the previous driver settled) before every tick.
2. **A stale `next` started a finished step again** (`NoSessionForADoneStep`, `finding-stale-next.prop`). `next` reads the run files while it runs, and a session of the step could end and write its artifact before the tick reached the step. `#ensure` then counted one ended attempt and started a second session. Now `#tick` notes which sessions had ended before it called `next` (`endedBefore`), and `#ensure` asks `next` again, instead of starting a session, when a session of the step or of its rerun ended after that.
3. **A tick that threw left no gate** (`finding-ask-throws.prop`). An error that was not a `SessionError` (for example ENOSPC from `sessions.create`) went to `#drain`, which only logged it; the run showed `working` and nothing kicked it again. Now `#drain` opens a `problem` gate with the message. The model leaves a throwing tick out.

## Model scope

`PaperDriver.tla` models one run and the Driver instances of the plugin. Each `await` of `#drain`, `#tick`, `#ensure`, `Comms.askAgent` and `Driver.start` is a step of its own; the code between two awaits is one step. A step may be followed by any other: another Driver's step, a session's step, a kick or a stalled answer, a SIGKILL, or the plugin's disable.

- `artifacts`, `sessions`, `retries` are on disk: the artifacts that `next` reads, one per step `<<base, pass>>`; the run session's keyed children with their key `<<base, pass, retry>>` and phase (`created`, `running`, `ended`); and `RunRecord.retries`.
- `drivers` holds a record per Driver instance (`live`, `disposed`, `prev`, `starting`, `pc`, `again`, the snapshot of `next`, `snap`, the sessions that had ended when the tick began, the loop index, the gates, the watched sessions). A SIGKILL drops every instance, ends every session that works (agent comms settles it before the plugin starts), and boots one new instance with no predecessor. A disable marks the current instance `disposed`, and an enable boots a new instance whose `start` waits for the old one.
- `next` is a function of `artifacts` (`Plan`). With `Pre`, it asks for `a`, then `b` and `c` together. Then `Walk` runs the back edges, `Edges` of them (0 to 2), in each pass: the critic `r<j>` answers `valid` (good) or `refine`; a `refine` whose edge has not run in an earlier pass (`Used`) asks for the refine step `e<j>`, which answers `wins` or `loses`. A win starts pass p + 1 at `r1` with new keys; a loss, or a refine whose edge already ran, goes on to the next critic, and after the last critic `next` is done. So `r1`, `e1` are the Ablation critic and the Full-set engineer with the Result comparison, and `r2`, `e2` the Meta-review and its refinement. A session writes nothing, an artifact or a broken one last, and a broken one makes `next` answer `invalid` for the key `<key>~1`.
- A session may fail to take its prompt (`AskFails`): its delegation ends, the driver opens a `problem` gate.

Bounds and assumptions:

- `PaperDriver`: at most `MaxSess = 4` sessions, `MaxRetry = 1`, `MaxRestarts = 1`, one disable and enable, `MaxUser = 2` user actions (a kick, or a stalled answer which kicks), `Pre` and no back edge. About 10 million states for each rule.
- `PaperDriverLive`: the same but `MaxUser = 1`. Strong fairness is not assumed; weak fairness holds for every step except the SIGKILL, the disable and the user. About 2.3 million states.
- `PaperDriverBack` and `PaperDriverBackLive`: no `Pre`, `Edges = 2`, `MaxSess = 6`, `MaxRestarts = 1`, no disable, `MaxUser = 1`. Six sessions reach pass 2 (`r1` refine, `e1` wins, `r1`, `r2` refine, `e2` wins, `r1` of pass 2). About 1.3 million states. With a disable as well the state space passes 20 million at depth 50, so the disable stays in `PaperDriver`, which has the same driver steps.
- `HoldUntilReady = TRUE` in both configs: a kick on an idle driver goes to `ready` (`#drain`'s `await this.#ready`) and ticks only after `DrainReady`, once the previous driver settled. `FALSE` is the model break of finding 1.
- The agent eventually ends its turn. `agent-comms` settles each cut child before the plugin starts.
- A session removed by the user (`onSessionRemoved`), `stop`, the `input-changed` and `budget` gates, `ask_authors` and a throwing tick (finding 3) are not in the model.

## The property

`driver.prop.ts` drives the real driver through `plugins/paper-pipeline/test/helpers.ts` (`newWorld`, `boot`, `shutDown`, `startRun`) with `BackEdgeUpstream`, which is `FakeUpstream` plus two back edges after the review accepts, each run once: pass 1 (`p1/draft/r0/drafter`, cause `ablation-refine`), then pass 2 (`p2/draft/r0/drafter`, cause `meta-refine`), and plus the latency of the python `next`. A case is a scenario and a script:

- scenario: `skip` and `broken` attempts by session key, up to three session keys held until released, one or two code tasks, optionally a `new_data` task (an `ask_authors` gate), the latency of `askAgent` (0, 25 or 70 ms, applied by wrapping `comms.askAgent`) and of `next` (0, 30 or 90 ms);
- script: 2 to 9 of kick (1 to 4 at once), restart (`shutDown`, then `boot`; with `kill`, the data dir is copied before the shutdown and put back after it, so the disk is as a SIGKILL leaves it), disable and enable (also while an `askAgent` is in flight), release a held key, answer the first open gate, wait.

After each step it checks OneWorkingPerKey and AttemptsBounded on the run session's children. At the end it releases every hold and runs the run to `finished`, answering each gate: after each wait the run must be `finished` or have a gate (RunSettles), and each `stalled` gate must have exactly 2 plus retries ended sessions (GateAtSecondAttempt). A working session is one that has neither `delegation.endedAt` nor a turn end after its task; the check reads the times of those two events, not `hasEnded`, so a break of `hasEnded` cannot hide.

`REGRESSIONS` in `driver.prop.ts` are scripts that run before the random cases. Each one catches a break of the real driver that the random scripts missed in a short run: three SIGKILL restarts of a held drafter (cut sessions are attempts), two disable and enable calls with a reviewer `askAgent` in flight, kicks during a slow `askAgent`, and parallel code tasks with an answer and a restart. A failing case prints `seed`; replay it with `MISHU_FORMAL_SEED=<seed> npm run verify:formal:paper-pipeline -- driver`.

A graceful `shutDown` waits for the driver's work and lets the runtime write a turn end, so it is a weaker restart than a SIGKILL. The model covers a kill in the middle of `askAgent`; the property reaches only kills after `askAgent` returned.

## Breaks

```sh
node .claude/skills/verify-mishu-formal-paper-pipeline/scripts/breaks.ts [word...]
```

It runs the shared runner `scripts/verify/breaks.ts`: one hand break at a time to the real code or the model, then the property or the single TLC rule that guards it, restore in `finally`, and `RED`, `GREEN` or `MISSING`. It holds `.scratch/breaks.lock` and refuses to start while `git diff` shows changes in a file it breaks, so commit first. A word filters by name or guard. The table is eleven breaks of `driver.ts` (a start although one works, a disposed driver not waited for, one attempt more, a cut session that is not an attempt, the gate at the first attempt, a second tick per kick, no kick when a watched session ends, `endedAt` ignored, a tick that does not wait for `#ready`, no `endedBefore` check, no gate for a tick that throws) and eleven of the model, two of them in `Walk` (a back edge that runs again in a later pass, a lost refinement that starts a pass). All 22 are RED at the sync commit. There is no model break of the tick serialization: the model has one `pc` per instance, so only the property carries it. Run `git status` afterwards.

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
   - A change that fixes a finding turns its line into a MISMATCH. Change it to `holds`.
   - A new break is a bug until a replay shows the model is wrong.
   - Never weaken a rule or a bound to make it pass.
4. Show that the changed part can still fail: break the new code by hand once, mirror the break in the model, see both go RED. Add the pair to `scripts/breaks.ts`.
5. Update the coverage table and the sync commit. Move the sync commit only after you have confirmed that the model describes the code at the new commit.

For drift that built up across commits made without this skill, use `/maintain-formal-verification-skill`.

## Coverage

Sync commit: eb073db (stop-button; the model and the properties are unchanged and all 18 verdicts matched at this commit, 13 minutes beside a comms run). The branch changed `plugins/agent-comms/src/comms.ts` in the steps the rows below name, and each row still holds. `#spawn` now reads `caller.runningSince` first and checks `callerStopped()` after `sessions.create` (the child's delegation ends and the call answers a refusal) and after `sessions.prompt` (`#stopWithCaller(child)`); `#startAssigned`'s `turn.done` continuation and `#settleDelegation` skip a child that was stopped with its caller (`#stoppedWithParent`); `Comms.#onStopped` stops the unended children of a stopped turn. None of that fires for a run whose session has no running turn, so `AskCreates`, `AskPrompts` and `AskFails` are the same steps. It does fire when the user presses Stop on the run session while it runs a chat turn (the first prompt of a run, `RUN_CHAT_INTRO`, or a message the user sends): the role sessions the driver started during that turn are stopped, and a start after the Stop answers a refusal, which `#ensure` turns into a `problem` gate. The model has no Stop, so that interplay is not covered (see Not covered). Earlier: a9596d5 (paper-followups; the model and the properties are unchanged and all 18 verdicts matched at this commit). That commit added two calls of `SessionService.setWaitingAt` to `service.ts` (`create` and `start`), which name the page a click on the waiting run session opens; they touch no ticker state, key or session a tick starts. Earlier: 6f96703 (run-waiting-state; the model and the properties are unchanged and all 18 verdicts matched at this commit). That commit changed `Driver.#drain`: after each tick and after a thrown tick it now calls `#publish`, which sets the run session's waiting mark from the open gates (`SessionService.setWaiting`) and then calls `onChange` as before, and `Driver.dispose` clears every mark before it waits for ticks in flight. Neither touches `ticker.state`, `again`, `#watched`, the keys or the sessions a tick starts, so no modelled step changes. Earlier text: 033aaaf ("Model both back edges of the paper run, each once with a pass of its own keys, and name the model's variables"); the driver code is the same as at 8ed95c9. The model describes `plugins/paper-pipeline/src/driver.ts`, the kicks of `service.ts`, the run view's use of `hasEnded` in `view.ts`, `upstream.ts`' step schema, `index.ts`' apply and teardown, and `Comms.askAgent` in `plugins/agent-comms/src/comms.ts` at that commit.

Files: `plugins/paper-pipeline/src/driver.ts`, `service.ts`, `view.ts`, `upstream.ts`, `index.ts`, `plugins/agent-comms/src/comms.ts` (`askAgent`, `#startAssigned`, `#spawn`, `#settleRestarted`, `#settleDelegation`), `packages/plugin-host/src/host.ts` (the 5 s teardown bound).

| Model | Code |
|---|---|
| `Plan`, `Walk`, `Group` (what `next` answers), `artifacts` | `upstream.ts` `NextStep`, `SESSION_KEY`; the run files `next` reads; the upstream `pipeline.py` back edges (SKILL.md "The next contract"); `test/fake-upstream.ts` and `BackEdgeUpstream` for the property |
| `KickRec`, `DrainReady` | `Driver.kick`, `#ticker`, `#drain` (`await this.#ready`, then the loop), `#takeAgain`: a disposed driver ignores it; an idle one drains once the previous driver settled; a busy one sets `again` |
| `NextReads`, `NextReturns`, `snap` | `Driver.#tick`: `endedBefore` taken before, then `await this.#deps.upstream.next(...)`; its `switch` builds `work` (`invalid` artifact: key `retryKey`, `<key>~<hash>`); `#drain`'s loop afterwards (`#publish`, which sets the waiting mark and calls `onChange`, then `#takeAgain`) |
| `Scan` | the `for (const item of work)` loop of `#tick` with `if (this.#disposed) break`, and `#ensure` up to its `await comms.askAgent`: `keyedChildren`, `hasEnded`, the `endedBefore` check (`EndedSince`, by step: the key without its retry suffix, so with its pass; kick again, start nothing), `#watch`, `ATTEMPTS_BEFORE_STALLED + retries`, the `stalled` gate |
| `AskCreates` | `Comms.askAgent`, `#startAssigned`, `#spawn` up to `await this.#sessions.create` returning the child with its `delegation` |
| `AskPrompts` | `#spawn` after `await this.#sessions.prompt`, then `#ensure`'s `sessions.rename` and `#watch` (a no-op once disposed) |
| `AskFails` | `#spawn`'s `catch`: `endDelegation` of the created child, `refused`; `#ensure`'s `problem` gate |
| `SessionWrites`, `SessionEnds` | the role's last file write; the idle turn end that `taskEnded` reads, and `#watch`'s `check` (unwatch, `kick`) |
| `ServerRestarts` | a SIGKILL, then `Comms.#settleRestarted` and `#settleDelegation` (`endDelegation` stamps `endedAt` on every closed child), then the plugin's `apply` |
| `StartDescribed`, `StartRuns`, `PreviousSettled` | `PaperRuns.start` (`describe`, then `driver.start`), `Driver.start` (`await this.#ready`, `kick` for every run), `Driver.settled`, `#track` |
| `Disable`, `Enable` | `PluginHost.disable` and `enable`: the teardown `service.dispose()` (`#disposed`, `#unwatch`, `settled`) bounded by `applyTimeoutMs`; `paperPipeline`'s `previous` and `PaperRuns.open({ previous })` |
| `UserKicks`, `AnswerStalled` | any caller of `Driver.kick`: `PaperRuns.create`, `stop`, `answer` (`registry.update` of `retries`, then `kick`) |

## Not covered

The run view and its states; the waiting mark on the run session (`#publish`, `Driver.dispose`, covered by driver.test.ts); a tick that throws (`#drain`'s `problem` gate, covered by `finding-ask-throws.prop`); the budget, `input-changed`, `ask_authors` gates and `stop` in the model (the property covers `ask_authors`); a session deleted by the user; the python `pipeline.py` itself (`next` is a function of the artifacts); what a role writes; the loss of a `retries` write to a crash between `registry.update` and its file write; a SIGKILL inside `Comms.askAgent` in the property; a Stop of the run session's own chat turn, which stops the role sessions the driver started during it (`Comms.#onStopped`) and makes a later `askAgent` of that turn answer a refusal (`#spawn`'s `callerStopped()`); more than one run (ticks of different runs share nothing); fsync.
