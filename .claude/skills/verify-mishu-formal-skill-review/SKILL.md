---
name: verify-mishu-formal-skill-review
description: Model-check Mishu's skill-review runner (plugins/skill-review/src/reviewer.ts and tracker.ts, and the side turn in plugins/acp-runtime/src/side-turn.ts) with TLA+ and TLC. It checks every interleaving of user messages, turn ends, review awaits, settings changes, timers and Reviewer.close within small bounds. Use it after any change to Reviewer #pump, #observe, #execute, #exclusive, #cancelRunning, close or update, to SessionTracker, to SideTurn.cancel, or to how SessionService.prompt appends events, and when asked whether a due review can be lost, run twice, or survive a user message or close, or whether a pull of a skill source can overlap a review.
---

# Verify the skill-review runner formally

The skill-review plugin counts tool calls per session. When a turn ends at or past the threshold it queues a review job, and `Reviewer.#pump` runs one review at a time, inline in the session or as a side turn (`style: 'fork'`, which runs as `fork` or `fresh`). A user message cancels a running review of the same session and gives the tracker the review's tool-call count back (decision SR13). This skill checks those promises against a TLA+ model of the code, over every order of events within the bounds below.

## Run

```bash
npm run verify:formal:skill-review
```

It needs java 11 or newer (`MISHU_JAVA` overrides the path) and runs in about a minute. `scripts/verify/formal/tlc.sh` downloads tla2tools 1.7.4 once, checks its sha256 and caches it in `~/.cache/mishu-formal`. The script prints one line per TLC config and exits non-zero if any result differs from the expected one. Each config's full TLC output, and the commit it ran on, go to `.work/verify-evidence/formal-skill-review/<timestamp>/` in the main checkout (`MISHU_VERIFY_EVIDENCE_ROOT` overrides the root). TLC opens an RMI port on every run. `tlc.sh` starts it through `scripts/verify/formal/LoopbackTlc.java`, which binds that port to 127.0.0.1, and a watcher (`scripts/verify/loopback.ts tree <pid>`, every 0.5 s) stops the run with exit 3 when any listener of the TLC process is wider than loopback.

```
ok    regression                                 pass
ok    inline-failure                             pass
ok    break-inline-failure-not-restored          ReviewNeverLost
```

Files, all in `scripts/verify/formal/skill-review/`: `SkillReview.tla` (the model), `cfg/*.cfg` (one TLC run each), `check.sh` (runs them and holds the expected result of each in `expect`). All configs are `ok` with no expected failure of the code: a `break-*` config is expected to fail, because the model has the code's behaviour changed on purpose.

## The properties

| Property | Plain sentence | Harm if broken |
|---|---|---|
| `AtMostOneReview` | At most one review runs at a time, in all sessions (SR6). | Two reviews edit the library at once, and the snapshot diff of `#conclude` blames one for the other's edits. |
| `ReviewNeverLost` | Tool calls that no review covered keep the tracker at the threshold or keep a job queued, unless a review of the session that may still run is in flight. | A due review silently never runs (the SR13 bug). |
| `NoRepeatReview` | A review starts only when tool calls that no review covered reach the threshold. | The agent reviews the same work twice. |
| `UserMessageWins` | Once a user message interrupts a review, its side turn has been sent `session/cancel`, and no inline review turn of it runs. A user message while the review is concluding is not an interruption (the review ran). | The review keeps the agent busy after the user spoke. |
| `SourceExcludesReview` | While Mishu applies a pull to a skill source (fast-forward, reset, link, remove), no review runs, and a pull waits for a running review before it starts (SS5). | The snapshot diff of `#conclude` blames the agent for the upstream change and writes the old content back into the clone. |
| `CloseClearsTimer` | After `Reviewer.close` no `#pump` timer is armed. | A timer fires into a closed reviewer. |
| `CloseCancelsSideTurn` | After `Reviewer.close` every live side turn has been sent `session/cancel`. | A review runs on after the plugin stopped. |
| `QueuedJobStarts` (liveness) | A queued job starts, unless reviews are switched off, the reviewer closes, or the job is an inline job that waits for its own session's running turn (`WaitsForItsSession`). The idle event of that session wakes it. | A job waits forever, for example a lost timer wake-up. |

"Covered" means covered by a review that the log records as run: any outcome but `cancelled` or `failed`. The model tracks it in two ghost fields, `callsNoLoggedReviewCovered` and `callsSinceLatestReviewBegan`. They exist only in the model. In the model, the review style `"side"` stands for the code's `style: 'fork'`, which `#execute` runs as `fork` or `fresh`.

## Configs

- `regression`: Sessions `{s1, s2}`, threshold 1, counts up to 1. `regression-threshold-2`: one session, threshold 2, counts up to 2. Both must pass all properties, including the liveness one. `failed-turn-is-due` is `regression` with one session and `FailedTurnCountsAsDue = TRUE` (see below).
- `<finding>` (`inline-runs-after-interruption`, `inline-failure`, `message-during-conclude`, `job-queued-during-review`, `close-before-side-turn`): one session and the one property the finding broke. Each passes.
- `break-<name>`: one edit of the code (constant `Break`), which must violate the property it names in `check.sh`. Each shows that a property can fail. Five of them revert exactly one of the five fixes: `inline-ignores-interruption`, `inline-failure-not-restored`, `cancel-in-conclude`, `inline-starts-while-busy`, `close-ignores-starting-side`. Two revert the source gate: `source-ignores-running` (a pull is applied while a review runs) and `pump-ignores-source` (a review starts while a pull is applied); both violate `SourceExcludesReview`. One reverts the failed-copy path: `snapshot-fail-not-restored` (a failed copy ends the review without giving the count back) violates `ReviewNeverLost`.

`FailedTurnCountsAsDue` says whether the tracker queues a review at a failed turn. The code says no (a failed turn ends with `status idle` and stop reason `cancelled`, which the tracker does not count as due). If a new stop reason for failure is counted as due, set it to TRUE in every config.

When a new finding shows up, add it as a `break-*`-style edit first (a `Break` value that models the broken code, with its own `cfg/break-*.cfg`), fix the model with the code, and keep the break.

## Findings

The five findings of the first run are fixed (decisions `FRF1` to `FRF8` in `docs/decisions.md`):

1. **inline-runs-after-interruption** (`UserMessageWins`): `#execute` reads `interruption` after `await load` and before the review prompt. Break: `inline-ignores-interruption`.
2. **inline-failure** (`ReviewNeverLost`): `shouldRestoreToolCalls(interruption, failed)` restores a failed review of any style. Break: `inline-failure-not-restored`.
3. **message-during-conclude** (`NoRepeatReview`): `#cancelRunning` ignores a review whose `phase` is `concluding`. Break: `cancel-in-conclude`.
4. **job-queued-during-review** (`NoRepeatReview`): `#pump` starts an inline job only while its own session is idle. Break: `inline-starts-while-busy`.
5. **close-before-side-turn** (`CloseCancelsSideTurn`): `close` sets `interruption = 'closed'` on a review in `snapshot`, and `#execute` cancels a side turn at once when any interruption is set. Break: `close-ignores-starting-side`.

Each has a vitest test in `plugins/skill-review/test/review.test.ts` that goes red when only that fix is reverted.

## Reading a result

- `ok`: the result matched. A pass covers the model within the bounds, not all of Mishu.
- `FAIL ... expected X, got Y`: open the `.out` file named on the line. TLC prints the shortest trace to the violation as `State n: <Action line ...>`, each followed by the whole record `x`. Read it with the pstack `/statechart` skill, which tells the shortest path in plain words and draws the state chart of a passing model.
- `got error`: TLC could not run the model, which is a parse error, a type error or a missing java. The `.out` file says which.

To tell a real bug from a modeling error, replay the trace against the code, step by step, with the coverage table below. Ask two things of every step. Can the code take it in that state? Is it one atomic step in the code? In JavaScript, everything between two awaits is atomic. A microtask chain, such as `turn.done` resolving into `#execute`, does not let an HTTP request in between. If every step can happen in the code, it is a bug: report it in the code's words and do not change the property. If a step cannot happen, fix the model and say what was wrong.

## Coverage record

Sync commit: `eed9ec1` (skill-sources, merged with origin/main at eda155b). The covered code last changed in skill-sources (the source gate `#exclusive`, the `#pump` guard, the release refusal, the extra await of `#registryNow`) and before it in paper-skills and fix-review-findings (7a9d629): the `phase` of a running review, the `closed` interruption, `shouldRestoreToolCalls(interruption, failed)`, the inline job that waits for its session, and `#failTurn` setting the failed status before it appends the idle event. At that commit the model describes the code and `npm run verify:formal:skill-review` passes all 23 configs. Move it forward only after you have checked that the model still describes the code at the new commit, and after the check has passed there.

Since paper-skills, `#execute` has more awaits between `await snapshot(library)` and the prompt (`#registryNow`, which since skill-sources also reads `SkillSources.owned()`, and `#snapshotAdopted`), all still in phase `snapshot`, and a failed copy of an adopted skill ends the review as a failed turn without prompting, so the count is restored as for `inline-failure`. The model now has that edge as `SnapshotFail` (pc `snapshot` straight to `conclude` with `failure`), checked by every config. `SessionTracker.feed` takes a config object and also tracks an `academicWriting` flag that never changes a signal, so no model change.

Since skill-sources, `Reviewer.#exclusive(work)` runs the apply step of a pull (fast-forward, reset, link, remove) alone: it counts a waiting pull in `#sourceWaiting`, waits while `#running !== null` or `#sourceBusy`, sets `#sourceBusy` for the work, and pumps at the end. `#pump` returns early while `#sourceBusy` or a pull waits, and the `.finally` of an `#execute` wakes a waiting pull before it pumps. The model has `SourceWant`, `SourceTake`, `SourceDone` and the guard in `Pump`. The fetch of a pull runs outside the gate and is not modeled.

`SessionTracker.feed` also names `failed` next to `cancelled` since fix-server-findings: a failed turn reports `stopReason` `failed`, and the tracker treats it as it treated `cancelled`.

| Model action or operator | Code |
|---|---|
| `Pump`, `Begin` | `plugins/skill-review/src/reviewer.ts` `Reviewer.#pump` (the inline job that waits for `#busy(job.session)` is `waitsForItsSession`; the fork wait and timer are `waitsForIdle`); the synchronous start of `#execute` up to `await snapshot` (`tracker.reset()` for a side turn; `running.phase` starts as `snapshot`) |
| `Enqueue`, the queueing in `TurnEnd` | `Reviewer.#observe` (`#jobs.set`, `#eligible`), `SessionTracker.feed` in `plugins/skill-review/src/tracker.ts` |
| `CancelRunning` (in `UserSend`) | `Reviewer.#observe`, `Reviewer.#cancelRunning` (a no-op while `phase` is `concluding`), `Reviewer.#cancelSide`, `SessionTracker.restore` |
| `AfterSnapshot`, `InlinePrompt` | `#execute` after `await snapshot`; for inline, `await sessions.load`, then the `interruption` check and `phase = 'prompting'` as one step; `SessionService.prompt` in `plugins/acp-runtime/src/sessions.ts` (busy check through `nextStatus` in `status.ts`, then the user event with origin `skill-review`) |
| `SideStart`, `SideStartFail` | `#execute` around `await this.#sessions.sideTurn` (`phase = 'prompting'`, then `cancelSide` when `interruption !== null`); `SessionService.sideTurn`, `startSideTurn` in `plugins/acp-runtime/src/side-turn.ts` |
| `SideFinish` | `#execute` after `await side.done` (`interruption ??= 'agent-cancelled'`) |
| `Settle`, `RestoresCount`, `LoggedAsRun` | `phase = 'concluding'` and `shouldRestoreToolCalls(interruption, failed)` in `plugins/skill-review/src/reviewer.ts`, both set at the end of `#execute` in one step, and the outcome choice in `Reviewer.#conclude` |
| `Finish` | the `.finally` in `#pump` (`#running = null`, then `#pump`) |
| `UserSend`, `ToolCall`, `TurnEnd`, `TurnFail` | `SessionService.prompt`, `#onUpdate`, `#finishTurn` (idle status), `#failTurn` (status `failed`, then `error` and `status idle` with stop reason `failed` through `UpdateMapper.failTurn`; the idle event pumps the reviewer and the tracker returns `review-ended` or `null`, never `due`). `FailedTurnCountsAsDue` is the tracker's rule for it |
| `Update`, `UpdatePump` | `Reviewer.update` (settings assigned after `await mkdir`, `#pump` after `await #persist` and `await onSettings`) |
| `TimerFire`, `Expire` | the `setTimeout` in `#pump`; `job.queuedAt + idleFallbackMs` |
| `SourceWant`, `SourceTake`, `SourceDone` | `Reviewer.#exclusive` in `plugins/skill-review/src/reviewer.ts` (`#sourceWaiting++`, the wait loop, `#sourceBusy = true`, then in `finally` `#sourceBusy = false`, `#wakeSources`, `#pump`), called by `SkillSources` in `plugins/skill-review/src/sources.ts` around the apply step of sync, reset and remove |
| `SnapshotFail` | the `failure` set in `#execute` when `#snapshotAdopted` throws: the prompt is skipped and `phase` goes to `concluding` with `failure !== null` |
| `Close` | `Reviewer.close` (`#closed`, `#stopObserving`, `clearTimeout`, `#stopForClose`: sets `interruption = 'closed'` and cancels the side turn, but only for a review in `snapshot` or a side review in `prompting`) |
| `sideCancel` | `SideTurn.cancel` sending `session/cancel`. Its error handling (`Adapter.lostReason`, which reads the SDK connection's close signal) is not modeled; `#cancelSide` reports any rejection |

A change to any function in this table needs a look at the model, even when the check still passes.

## Bounds and assumptions

- One pull at a time (`SkillSources` serializes its operations), modeled as one `sourceWaiting` and one `sourceBusy` flag. The close of the reviewer does not stop a pull that waits or runs.
- At most two sessions, threshold 1 or 2, tool-call counts capped at 2, and one `#execute` slot (`ExecuteSlots`; two under `break-no-running-guard`, so that a second review can start).
- `waitUntilIdle` is on, and `enabled` and `style` change through `update`. `threshold`, `includeSubagents`, `skipNonInteractive` and the session kinds are fixed. One `update` is in flight at a time.
- The session status `"busy"` is the code's `running` or `needs-permission`, which `Reviewer.#busy` also treats as one. Skill writes that reset the count, the restart replay in `Reviewer.start`, the library judge, and the log and registry writes are left out.
- Fairness: awaits resolve, side turns and inline review turns end, timers fire and deadlines pass. The user's own turns may run forever, and the user never has to act.
- After `await sessions.load` on a live session, `SessionService.prompt` waits only for microtasks, so the `interruption` check and the user event of the review prompt are one step (`InlinePrompt`).
- Every `.catch` that reports through `onProblem` is assumed not to throw.

## When you change the covered code

1. Find the actions the change touches in the coverage table, and edit those actions so they say what the code now does, keeping one await-to-await step as one action.
2. Run `npm run verify:formal:skill-review`.
3. If a property fails, replay the trace as described above. Never change a property to make it pass unless the promise changed on purpose, and cite the decision in `docs/decisions.md` that changed it.
4. Break the new code the way a property guards against, model the break as a `Break` value with its own `cfg/break-*.cfg`, and confirm that the check catches it.
5. Update the coverage table and move the sync commit forward.
