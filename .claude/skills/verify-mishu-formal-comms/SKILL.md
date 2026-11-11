---
name: verify-mishu-formal-comms
description: Model-check the agent-to-agent promises of plugins/agent-comms with TLA+ and TLC. A message is delivered only to an idle session, oldest first, once, and never lost; it is held while the receiver waits on the user and never answers a permission; handoff and assign return exactly one result; the depth cap and the allow-list hold. Use after any change to plugins/agent-comms/src, to the prompt, open, permission or turn-end paths of plugins/acp-runtime/src/sessions.ts, to plugins/acp-runtime/src/status.ts, or to the server routes that prompt a session or answer a permission.
---

# Verify Mishu agent-comms formally

Two TLA+ models describe how `plugins/agent-comms` and `SessionService` interleave on the Node event loop. TLC checks every order of their steps within the bounds below. A pass covers the model and the bounds, not all of Mishu.

## Run

```sh
npm run verify:formal:comms                       # every rule, about 45 s
npm run verify:formal:comms -- CommsDeliveryOpen  # one config (or one spec name)
```

`run.sh` checks each rule in its own TLC run through the shared runner `scripts/verify/formal/tlc.sh` (tla2tools 1.7.4, pinned by sha256, cached in `~/.cache/mishu-formal`, Java 21). It compares each verdict with `scripts/verify/formal/comms/expected.txt`, whose lines read `spec cfg rule verdict`.

- Exit 0. Every verdict matches `expected.txt`. A rule recorded as `breaks` would be a known finding. Today all 21 lines are `holds`.
- Exit 1. A line is marked `MISMATCH`. Either a rule that held now breaks (a new bug or a model that no longer fits the code) or a rule recorded as `breaks` now holds (the code was fixed, so change its line to `holds`).
- Exit 2. TLC did not finish. The log path is printed.

TLC output goes to `.scratch/formal-comms/run-<time>/<Cfg>-<Rule>.out` (gitignored), or to `--out DIR`.

## The rules

| Config | Rule | The promise, in one sentence | The harm if it breaks |
|---|---|---|---|
| CommsDelivery, CommsDeliveryOpen | NeverDeliveredTwice | Each message starts at most one turn of its receiver. | An agent acts twice on one request. |
| same | OldestFirst | Messages start turns in the order they were sent, and none is delivered while an older one waits. | Replies and instructions arrive out of order. |
| same | NeverLost | A message ends `failed` only when the receiver's agent cannot be reached, never because the receiver was busy or still opening. | A message is dropped and its sender is never told. |
| same | HeldWhileWaitingOnUser | A waiting message is `blocked` exactly while the receiver is `needs-permission`, and `queued` otherwise. | The Messages tab shows the wrong reason a message waits. |
| same | MessageNeverAnswersPermission | Only the user, or the end of the turn, settles the receiver's permission request. | An agent message counts as the user's consent. |
| same | UserPromptNeverPreempted | A prompt the user sends to a session that is idle, closed or failed is never refused because a message took the turn; a message yields to a waiting user prompt. | The user's own prompt gets an error. |
| CommsDelivery | EveryMessageSettles | Every waiting message ends up `delivered` or `failed`. | A message waits forever. |
| CommsDelegation | DepthCapped | No session created through the tools is deeper than 2. | Delegation chains grow without bound. |
| CommsDelegation | OneResultPerCall | Each handoff or assign returns one tool result, and each assign sends at most one result message. | The caller gets two answers. |
| CommsDelegation | HandoffReturnsAfterChildStops | A handoff returns only after its child's turn has ended. | A child keeps working after its caller gave up. |
| CommsDelegation | OnlyTheUserConsents | A child's permission is allowed only by the user; a caller's cancel only denies it. | A parent agent approves its child's actions. |
| CommsDelegation | AllowListHolds | Every `send_message` goes between a session and its parent or child. | Sessions message strangers. |
| CommsDelegation | EveryCallAnswers | Every tool call eventually returns, and every assign eventually sends its result message. | A caller waits forever. |
| all | NoDeadlock | The model never reaches a state with no step out. | |

`CommsDeliveryOpen` is `CommsDelivery` with `CONSTRAINT ReceiverStaysOpen`, meaning no `#open` is in flight. It was added while NeverLost and UserPromptNeverPreempted broke in the full model, so that they could still catch new bugs outside `#open`. It stays as a cheap smaller scope.

## Fixed findings

Both findings recorded by the first run are fixed. The design is a mailbox that holds a message for a receiver that is not ready. Akka's `Stash` (`unstashAll` when an actor finishes starting) and Akka's priority mailbox are the prior art. See docs/decisions.md, "Fix-comms-findings workstream".

1. **NeverLost.** A message to a session whose agent was being opened used to end `failed`.
   - Path A: the user prompts a closed session and a child messages it, so both `prompt` calls wait on `live.opening`. The user resumes first, so the message's `prompt` threw `session is running`.
   - Path B: `#open` had run `#attach` and was still awaiting `session/load`. `#ensureLive` returned at once because `live.adapter` was set, and `#transition(live, 'prompt')` threw `session is closed`.
   - The fix. `#ensureLive` waits on `live.opening` first, even when `live.adapter` is set. `Comms.#pump` calls `SessionService.promptIfIdle`, which returns `{ kind: 'deferred' }` instead of throwing when the receiver is not idle or failed after it is live. The message stays queued, and the next status change runs `#pump` again.
2. **UserPromptNeverPreempted.** The message's `prompt` used to win the turn, and the user's `POST /api/sessions/:id/prompt` was refused. Now `prompt` counts itself in `live.promptsWaiting` from its call until its turn starts, and `promptIfIdle` yields while the count is above zero, in whichever order the two resumed.

The model's `UserPrompts` action (`userBusy` is `live.promptsWaiting > 0`) stands for any prompt caller that runs in its own macrotask. That covers the server route and skill-review's inline review, which awaits a library snapshot before it prompts.

## Read a result

Read every result with the pstack `/statechart` skill. Give it the spec and a config that lists the rule. When a rule breaks, it prints the shortest path to the break in plain words. When the check passes, it draws how the session moves between states. Keep its output under `.scratch/`. If it cannot install TLC itself, point it at the jar that `tlc.sh` caches in `~/.cache/mishu-formal`.

Tell a real bug from a modeling error like this. Replay the path step by step against the code, using the coverage table below.

- A macrotask action can run only when `sync` and `mq` are both empty. That is the Node rule that microtasks drain first.
- An `mq` item is an await continuation, and its order is the order the code awaited in.
- If a step cannot happen in the code, the model is wrong. Fix the model, and say what was wrong.
- If every step can happen, it is a bug. Prove it with a vitest that drives the real `Comms` and `SessionService` through `plugins/agent-comms/test/helpers.ts` (`boot`, `newRoot`, `say`). Run that test from `.scratch/`, and do not add it to the suite.

The replay of the two findings is kept with the run evidence in `.work/verify-evidence/formal-comms/` of the main Mishu checkout.

## When the code changes

1. Find the covered code your change touches in the table below. If it touches none of it, the models still hold, so run `run.sh` once and stop.
2. Edit the model so that each action again matches its function. Keep the step boundaries: an `await` in the code splits a step, and synchronous code between awaits stays one step. A status listener and the `#pump` it calls run inside the step that made the transition.
3. Run `run.sh`.
   - A change that fixes a finding turns its line into a MISMATCH. Change the line to `holds`.
   - A new break is a bug until a replay shows the model is wrong.
   - Never weaken a rule or a bound to make it pass.
4. Show that the changed part can still fail. Break the new code by hand once, mirror the break in the model, and see the rule break. Then restore both.
5. Update the coverage table and the sync commit below. Move the sync commit only after you have confirmed that the models describe the code at the new commit.

For drift that built up across commits made without this skill, use `/maintain-formal-verification-skill`.

## Coverage

Sync commit: 03fd6af (the fix-comms-findings merge of main; since f2724bb the covered files changed in the mailbox fix, in `createMishuServer` taking the data-dir lock before it starts, and in `#failTurn` holding its closing events in a local, none of which touches a route, a status transition or a permission settle other than the fix, so both models describe `plugins/agent-comms/src`, `plugins/acp-runtime/src/sessions.ts` and `status.ts`, and `apps/server/src/server.ts` at this commit).

Sync commit: 4a1e8a2 (fix-server-findings, merged with main at 4d52fdf). Since f2724bb `#finishTurn` first resolves the requests still pending, as `#failTurn` always did, so a status listener sees `needs-permission`, `running`, `idle` where it saw `needs-permission`, `idle`. The message queue ends in the same state, because a waiting message is `blocked` only while the receiver is `needs-permission` and `running` is not deliverable. `bash scripts/verify/formal/comms/run.sh` matches every expected line at this commit. At f2724bb (the formal-comms merge into main; since 866856e the covered sessions.ts changed only in what `#finishTurn`, `#failTurn` and `#load` append and in `#explainFailure` calling `Adapter.lostReason`, none of which changes a live status transition or a permission settle; both models describe `plugins/agent-comms/src`, `plugins/acp-runtime/src/sessions.ts` and `status.ts`, and `apps/server/src/server.ts` at this commit).

Files: `plugins/agent-comms/src/comms.ts`, `queue.ts`, `team.ts`, `plugins/acp-runtime/src/sessions.ts`, `status.ts`, `apps/server/src/server.ts`.

`CommsDelivery.tla`:

| Action | Code |
|---|---|
| `Step` | `status.ts` `LIVE_TRANSITIONS`, `nextStatus`; `sessions.ts` `SessionService.#transition` |
| `Deliverable`, `WaitingState`, `Refreshed`, `Oldest` | `team.ts` `isDeliverable`; `queue.ts` `waitingState`, `MessageQueue.refresh`, `MessageQueue.oldestWaiting` |
| a `PumpOn` item in `sync` | the `onStatus` listener in the `Comms` constructor (`refresh`, then `#pump`), and `Comms.#enqueue` |
| `SendMessage` | `comms.ts` `Comms.sendMessage`, `Comms.#enqueue`; `queue.ts` `MessageQueue.enqueue` |
| `Pump`, `EnsureLive` | `comms.ts` `Comms.#pump` up to `await this.#sessions.promptIfIdle`; `sessions.ts` `SessionService.promptIfIdle` up to `await this.#ensureLive`; `#ensureLive` (join `live.opening` first, then return if `live.adapter` is set, else start `#open`); `#open` up to its first await |
| `MessagePromptResumes`, `MessageOutcome` | `sessions.ts` `SessionService.promptIfIdle` after `await this.#ensureLive`: it yields (`{ kind: 'deferred' }`) when `live.promptsWaiting > 0`, the adapter is null or the status is not `idle` or `failed`, and otherwise `#startTurn` |
| `PumpSettles` | `comms.ts` `Comms.#pump` after its await: `markDelivered` for a started turn, nothing for a yield, `markFailed` for a throw, then `#delivering.delete` and the next `#pump` |
| `UserPrompts` | `server.ts` route `POST /api/sessions/:id/prompt` to `SessionService.prompt` up to `await this.#ensureLive`, which has already done `live.promptsWaiting += 1` |
| `UserPromptResumes` | `SessionService.prompt` after `await this.#ensureLive` for the user's call: `#startTurn`, then `promptsWaiting -= 1` |
| `OpenAttaches` | `sessions.ts` `#load` or `#renew` calling `#attach` |
| `OpenFinishes` | `sessions.ts` `#open`'s last line `#transition(live, 'open')` |
| `OpeningSettles` | `#ensureLive`'s `live.opening.then(() => live)` resuming the callers that waited, in the order they called |
| `OpenFails` | `#open` rejects: `#adapter` fails to start, `#load`'s catch, or the session is gone |
| `AgentAsksPermission` | `sessions.ts` `#onPermission` |
| `UserAnswersPermission` | `server.ts` route `POST /api/sessions/:id/permission`; `SessionService.answerPermission`, `#resolvePermission` |
| `TurnEnds` | `sessions.ts` `#finishTurn` |
| `TurnFails` | `sessions.ts` `#failTurn` (it settles pending permissions first) |
| `AgentExits` | `sessions.ts` `#adapterLost` |

`CommsDelegation.tla`:

| Action | Code |
|---|---|
| `StartDelegation` | `comms.ts` `Comms.handoff`, `Comms.assign`, `#spawn` up to `await this.#sessions.create`; `team.ts` `depthOf`, `MAX_DEPTH` |
| `ChildCreated` | `#spawn` after `create`: `lastSeq`, `prompt(child)`, the `done` wrapper; `handoff` starting its race; `assign` returning `ok` |
| `ChildCreateFails` | `#spawn`'s `catch` of a `SessionError` |
| `ChildTurnEnds`, `ChildTurnFails`, `Settle` | the child's `#finishTurn` or `#failTurn`; `handoff`'s `Promise.race` continuation and `#resultOf`; `assign`'s `turn.done.then` and `#enqueue` |
| `HandoffStopsWaiting` | `handoff`'s timer or abort listener; `SessionService.cancel` up to `await notify` |
| `CancelSent` | `handoff` after `await this.#sessions.cancel`, then `await turn.done` |
| `ChildAsksPermission`, `UserAnswersChild` | the child's `#onPermission`, `answerPermission` |
| `SendMessage`, `CallerAndChildren` | `Comms.sendMessage`, `#allow`; `team.ts` `callerAndChildren` |

## Bounds and assumptions

- `CommsDelivery` has one receiver, `N = 2` messages and `MaxUser = 2` user prompts, with permission requests, turn failures and agent exits that can repeat. It has about 13,000 states (about 1,800 for `CommsDeliveryOpen`).
- `CommsDelegation` has `K = 4` sessions, the root plus three. Each session makes at most one tool call. It has about 49,000 states.
- Every agent turn eventually ends. That includes a turn cancelled by `session/cancel`, because ACP requires a reply to the cancelled prompt. This is strong fairness on turn end in both models. An agent that ignores a cancel holds a handoff past its timeout, and the models do not check that case.
- The user eventually answers a permission request.

## Not covered

Message text and framing; `#resultOf`'s mapping of error events (tests cover it); the loopback MCP server and its Host and Origin checks; persistence and restart, since the queue is in memory; `dispose`; parallel tool calls from one session; a user cancel aimed at the receiver of messages; and more than one receiver at a time.
