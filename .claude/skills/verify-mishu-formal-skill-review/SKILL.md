---
name: verify-mishu-formal-skill-review
description: Model-check Mishu's skill-review runner (plugins/skill-review/src/reviewer.ts and tracker.ts, and the side turn in plugins/acp-runtime/src/side-turn.ts) with TLA+ and TLC. It checks every interleaving of user messages, turn ends, review awaits, settings changes, timers and Reviewer.close within small bounds. Use it after any change to Reviewer #pump, #observe, #execute, #cancelRunning, close or update, to SessionTracker, to SideTurn.cancel, or to how SessionService.prompt appends events, and when asked whether a due review can be lost, run twice, or survive a user message or close.
---

# Verify the skill-review runner formally

The skill-review plugin counts tool calls per session. When a turn ends at or past the threshold it queues a review job, and `Reviewer.#pump` runs one review at a time, inline in the session or as a side turn (`style: 'fork'`, which runs as `fork` or `fresh`). A user message cancels a running review of the same session and gives the tracker the review's tool-call count back (decision SR13). This skill checks those promises against a TLA+ model of the code, over every order of events within the bounds below.

## Run

```bash
npm run verify:formal:skill-review
```

It needs java 11 or newer (`MISHU_JAVA` overrides the path) and runs in about a minute. `scripts/verify/formal/tlc.sh` downloads tla2tools 1.7.4 once, checks its sha256 and caches it in `~/.cache/mishu-formal`. The script prints one line per TLC config and exits non-zero if any result differs from the expected one. Each config's full TLC output, and the commit it ran on, go to `.work/verify-evidence/formal-skill-review/<timestamp>/` in the main checkout (`MISHU_VERIFY_EVIDENCE_ROOT` overrides the root).

```
ok    regression                                 pass
ok    finding-inline-failure                     ReviewNeverLost
ok    break-reset-after-snapshot                 ReviewNeverLost
```

Files, all in `scripts/verify/formal/skill-review/`: `SkillReview.tla` (the model), `cfg/*.cfg` (one TLC run each), `check.sh` (runs them and holds the expected result of each in `expect`).

## The properties

| Property | Plain sentence | Harm if broken |
|---|---|---|
| `AtMostOneReview` | At most one review runs at a time, in all sessions (SR6). | Two reviews edit the library at once, and the snapshot diff of `#conclude` blames one for the other's edits. |
| `ReviewNeverLost` | Tool calls that no review covered keep the tracker at the threshold or keep a job queued, unless a review of the session that may still run is in flight. | A due review silently never runs (the SR13 bug). |
| `NoRepeatReview` | A review starts only when tool calls that no review covered reach the threshold. | The agent reviews the same work twice. |
| `UserMessageWins` | Once a user message interrupts a review, its side turn has been sent `session/cancel`, and no inline review turn of it runs. | The review keeps the agent busy after the user spoke. |
| `CloseClearsTimer` | After `Reviewer.close` no `#pump` timer is armed. | A timer fires into a closed reviewer. |
| `CloseCancelsSideTurn` | After `Reviewer.close` every live side turn has been sent `session/cancel`. | A review runs on after the plugin stopped. |
| `QueuedJobStarts` (liveness) | A queued job starts, unless reviews are switched off or the reviewer closes. | A job waits forever, for example a lost timer wake-up. |

"Covered" means covered by a review that the log records as run: any outcome but `cancelled` or `failed`. The model tracks it in two ghost fields, `callsNoLoggedReviewCovered` and `callsSinceLatestReviewBegan`. They exist only in the model. In the model, the review style `"side"` stands for the code's `style: 'fork'`, which `#execute` runs as `fork` or `fresh`.

## Configs

- `regression`: Sessions `{s1, s2}`, threshold 1, counts up to 1. `regression-threshold-2`: one session, threshold 2, counts up to 2. Both must pass all properties, including the liveness one. They leave out the interleavings of the reported findings through the constant `Exclude`, so that they still check every other interleaving.
- `finding-<name>`: the current code, with that finding's interleavings left in. Each must violate its property. Each finding is described below.
- `break-<name>`: one edit of the code (constant `Break`), which must violate the property it names in `check.sh`. Each shows that a property can fail.

When a finding is fixed in the code, update the model to the fix. `finding-<name>` should then pass. Remove the name from `Findings` and `Exclude` in the model and every cfg, delete `cfg/finding-<name>.cfg`, and delete its line in `check.sh`.

## Findings at the sync commit

1. **inline-runs-after-interruption** (`UserMessageWins`). The user sends a message while an inline review awaits `snapshot` or the `ensureLive` in `SessionService.prompt`. `#cancelRunning` sets `interruption = 'user-message'` and restores the count. The inline branch of `#execute` never reads `interruption`, so when the user's turn has ended, `sessions.prompt` starts the review turn anyway. The log says "Skill review: cancelled", while `#conclude` still applies its skill edits.
2. **inline-failure** (`ReviewNeverLost`). An inline review turn fails, for example because the agent exits. The review's user event had set the count to 0, and `#execute` restores only for side turns (`failure !== null && style !== 'inline'`). So nothing is owed any more although the log says "Skill review: failed". Reproduced on the real code with the fake agent: a review prompt containing `crash` gave `failed (... exited (code 3))`, then `toolCalls()` read 0, and the next turn end queued nothing (5 of 5 runs).
3. **message-during-conclude** (`NoRepeatReview`). A review has ended and the log will record it as run. While `#conclude` awaits its snapshot and log write, the user sends a message, and `#cancelRunning` restores the review's tool-call count. The user's next turn end queues the same work again. Reproduced on the real code: an inline review at threshold 3, then a `pong` sent as soon as the review turn went idle. The log read `3 Skill review: nothing saved | 3 Skill review: nothing saved` (5 of 5 runs).
4. **job-queued-during-review** (`NoRepeatReview`). A review of a session starts from the queue while that session's own turn is still running (an inline review does not wait for idle). That turn ends before the review sends its prompt, and it queues a new job with the same count. The review then covers that turn, and the queued job runs a second review over the same work.
5. **close-before-side-turn** (`CloseCancelsSideTurn`). `Reviewer.close` runs while a side-turn review awaits `snapshot` or `sessions.sideTurn`. `close` cancels `#running.side`, which is still null, and sets no interruption. When `sideTurn` returns, `#execute` sends the side prompt and never cancels it.

These are reported, not fixed: this skill changes no product code.

## Reading a result

- `ok`: the result matched. A pass covers the model within the bounds, not all of Mishu.
- `FAIL ... expected X, got Y`: open the `.out` file named on the line. TLC prints the shortest trace to the violation as `State n: <Action line ...>`, each followed by the whole record `x`. Read it with the pstack `/statechart` skill, which tells the shortest path in plain words and draws the state chart of a passing model.
- `got error`: TLC could not run the model, which is a parse error, a type error or a missing java. The `.out` file says which.

To tell a real bug from a modeling error, replay the trace against the code, step by step, with the coverage table below. Ask two things of every step. Can the code take it in that state? Is it one atomic step in the code? In JavaScript, everything between two awaits is atomic. A microtask chain, such as `turn.done` resolving into `#execute`, does not let an HTTP request in between. If every step can happen in the code, it is a bug: report it in the code's words and do not change the property. If a step cannot happen, fix the model and say what was wrong.

## Coverage record

Sync commit: `5bfb570` (fix-server-findings, merged with main at acd8670). `SessionTracker.feed` now names `failed` next to `cancelled` (the same behaviour as before, when a failed turn was labelled `cancelled`; the model needed no change). Before that, at `a47cf5a` (main, the sicko-followup merge), the covered files last changed: the restore condition became `shouldRestoreToolCalls` (the same rule, checked case by case against the old condition) and `SideTurn.cancel` now decides with `Adapter.lostReason`. At that commit the model describes the code. Move it forward only after you have checked that the model still describes the code at the new commit, and after `npm run verify:formal:skill-review` has passed there.

| Model action or operator | Code |
|---|---|
| `Pump`, `Begin` | `plugins/skill-review/src/reviewer.ts` `Reviewer.#pump`; the synchronous start of `#execute` up to `await snapshot` (`tracker.reset()` for a side turn) |
| `Enqueue`, the queueing in `TurnEnd` | `Reviewer.#observe` (`#jobs.set`, `#eligible`), `SessionTracker.feed` in `plugins/skill-review/src/tracker.ts` |
| `CancelRunning` (in `UserSend`) | `Reviewer.#observe`, `Reviewer.#cancelRunning`, `Reviewer.#cancelSide`, `SessionTracker.restore` |
| `AfterSnapshot`, `InlinePrompt` | `#execute` after `await snapshot`; `SessionService.prompt` in `plugins/acp-runtime/src/sessions.ts` (busy check through `nextStatus` in `status.ts`, then the user event with origin `skill-review`) |
| `SideStart`, `SideStartFail` | `#execute` around `await this.#sessions.sideTurn`; `SessionService.sideTurn`, `startSideTurn` in `plugins/acp-runtime/src/side-turn.ts` |
| `SideFinish` | `#execute` after `await side.done` (`interruption ??= 'agent-cancelled'`) |
| `Settle`, `RestoresCount`, `LoggedAsRun` | `shouldRestoreToolCalls` in `plugins/skill-review/src/reviewer.ts`, called at the end of `#execute`, and the outcome choice in `Reviewer.#conclude` |
| `Finish` | the `.finally` in `#pump` (`#running = null`, then `#pump`) |
| `UserSend`, `ToolCall`, `TurnEnd`, `TurnFail` | `SessionService.prompt`, `#onUpdate`, `#finishTurn` (idle status), `#failTurn` (error, then idle status with `stopReason` `failed`; the live status is `failed`). `TurnFail` leaves the count alone and ends a review turn, which is what `SessionTracker.feed` does for `stopReason` `failed`, the same line as for `cancelled` |
| `Update`, `UpdatePump` | `Reviewer.update` (settings assigned after `await mkdir`, `#pump` after `await #persist` and `await onSettings`) |
| `TimerFire`, `Expire` | the `setTimeout` in `#pump`; `job.queuedAt + idleFallbackMs` |
| `Close` | `Reviewer.close` (`#closed`, `#stopObserving`, `clearTimeout`, `#cancelSide(#running?.side)`) |
| `sideCancel` | `SideTurn.cancel` sending `session/cancel`. Its error handling (`Adapter.lostReason`, which reads the SDK connection's close signal) is not modeled; `#cancelSide` reports any rejection |

A change to any function in this table needs a look at the model, even when the check still passes.

## Bounds and assumptions

- At most two sessions, threshold 1 or 2, tool-call counts capped at 2, and one `#execute` slot (`ExecuteSlots`; two under `break-no-running-guard`, so that a second review can start).
- `waitUntilIdle` is on, and `enabled` and `style` change through `update`. `threshold`, `includeSubagents`, `skipNonInteractive` and the session kinds are fixed. One `update` is in flight at a time.
- The session status `"busy"` is the code's `running` or `needs-permission`, which `Reviewer.#busy` also treats as one. Skill writes that reset the count, the restart replay in `Reviewer.start`, the library judge, and the log and registry writes are left out.
- Fairness: awaits resolve, side turns and inline review turns end, timers fire and deadlines pass. The user's own turns may run forever, and the user never has to act.
- Every `.catch` that reports through `onProblem` is assumed not to throw.

## When you change the covered code

1. Find the actions the change touches in the coverage table, and edit those actions so they say what the code now does, keeping one await-to-await step as one action.
2. Run `npm run verify:formal:skill-review`.
3. If a property fails, replay the trace as described above. Never change a property to make it pass unless the promise changed on purpose, and cite the decision in `docs/decisions.md` that changed it.
4. Break the new code the way a property guards against, model the break as a `Break` value with its own `cfg/break-*.cfg`, and confirm that the check catches it.
5. Update the coverage table and move the sync commit forward.
