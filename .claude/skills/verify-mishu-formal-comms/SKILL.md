---
name: verify-mishu-formal-comms
description: Model-check the agent-to-agent promises of plugins/agent-comms with TLA+ and TLC, and property-check the real durable queue with fast-check. A message is delivered only to an idle session, oldest first, once, and never lost, also across server crashes and restarts, a failed transcript write, and agent comms disabled and enabled again inside one server; the transcript shows a message only once it is written and delivered; the startup pump opens at most two receivers at a time; it is held while the receiver waits on the user and never answers a permission; handoff and assign return exactly one result, and an assign result lost in a restart is sent once; the depth cap and the allow-list hold. Use after any change to plugins/agent-comms/src, to the prompt, open, permission or turn-end paths of plugins/acp-runtime/src/sessions.ts, to plugins/acp-runtime/src/status.ts or jsonl.ts, or to the server routes that prompt a session or answer a permission.
---

# Verify Mishu agent-comms formally

Three TLA+ models describe how `plugins/agent-comms` and `SessionService` interleave on the Node event loop, including a server that dies at any point and starts again on the same files. TLC checks every order of their steps within the bounds below. A fast-check property, `durable.prop.ts`, runs the same promises on the real queue, runtime and fake agent across crashes. A pass covers the models, the property and the bounds, not all of Mishu.

## Run

```sh
npm run verify:formal:comms
npm run verify:formal:comms -- CommsDeliveryOpen  # one config (or one spec name)
npm run verify:formal:comms -- durable            # only the fast-check property, about 25 s
```

`run.sh` checks each rule in its own TLC run through the shared runner `scripts/verify/formal/tlc.sh` (tla2tools 1.7.4, pinned by sha256, cached in `~/.cache/mishu-formal`, Java 21). It compares each verdict with `scripts/verify/formal/comms/expected.txt`, whose lines read `spec cfg rule verdict`. TLC's RMI port binds loopback only and a watcher stops the run if it does not; the details are in `verify-mishu-formal-shell`.

- Exit 0. Every verdict matches `expected.txt`, and the property holds. A rule recorded as `breaks` would be a known finding. Today all 29 lines are `holds`. The whole run takes about 7 minutes; `CommsDelegation EveryCallAnswers` is the longest line.
- `MISHU_FORMAL_RUNS` (default 12) sets the property's case count and `MISHU_FORMAL_SEED` replays one. Each case boots the stack up to six times, about 2 s.
- Exit 1. A line is marked `MISMATCH`. Either a rule that held now breaks (a new bug or a model that no longer fits the code) or a rule recorded as `breaks` now holds (the code was fixed, so change its line to `holds`).
- Exit 2. TLC did not finish. The log path is printed.

Regression seeds. Each seed below once failed and is also kept as a script in `REGRESSIONS` in `durable.prop.ts`, which runs before the random cases. Replay one with `MISHU_FORMAL_SEED=<seed> npm run verify:formal:comms -- durable`.

| Seed | Script | Cause |
|---|---|---|
| -1594619051 | `breakDisk` b twice, restart, send b to root, send root to a, re-apply | A harness error. The second `breakDisk` moved the first one's directory to the aside path and `repairDisk` restored that directory as the events file, so the store skipped session b on the restart (`unknown calling session`). |
| -1630323882 | send root to b, send root to a, `busy` b, re-apply (awaited), `breakDisk` b | A harness error. `breakDisk` renamed the events file and then made a directory, and the store's queued append recreated the file between the two calls (`EEXIST`). |

The context menus add two entry points, `Comms.askAgent` and `Comms.sendFromUser`. They run the same private steps as the agent tools (`#startAssigned` behind `assign`, `#send` behind `send_message`), so the `Assign` and `SendMessage` actions of the models stand for both callers. The only difference is the `origin` field of a message and the framing text, which no model rule reads. A change that gives the user routes their own queue, depth or allow-list code needs a model change.

`breakDisk` makes the events file read-only (created empty and read-only when the writer has not made it yet), asserts that the file refuses writes, and `repairDisk` makes it writable again. Each step is one atomic call, so no writer of the store can slip in between.

TLC output goes to `.scratch/formal-comms/run-<time>/<Cfg>-<Rule>.out` (gitignored), or to `--out DIR`.

## The rules

| Config | Rule | The promise, in one sentence | The harm if it breaks |
|---|---|---|---|
| CommsDelivery, CommsDeliveryOpen | NeverDeliveredTwice | Each message is sent to the receiver's agent at most once, across restarts. | An agent acts twice on one request. |
| same | NeverDuplicated | No transcript holds the user event of one message twice, on disk across restarts or in memory across a disable and enable. | The user sees a message twice and cannot tell which the agent answered. |
| same | OldestFirst | Messages start turns in the order they were sent, and none is delivered while an older one waits. | Replies and instructions arrive out of order. |
| same | NeverLost | A message ends `failed` only when the receiver's agent cannot be reached, with `receiver-gone` when the receiver was deleted while the server was down, or with `write-failed` when its own transcript write failed; never because the receiver was busy, still opening, the server restarted or agent comms was re-applied. A message counted `delivered` is in the transcript on disk. | A message is dropped and its sender is never told, or is counted delivered although no transcript holds it. |
| same | TranscriptAgreesWithQueue | While agent comms is enabled, a message whose user event the in-memory transcript holds is `delivered`, unless the pump that owns its delivery is still between steps. | The Messages tab shows `queued` for a message the agent is already working on, or the transcript shows a message whose write failed. |
| same | HeldWhileWaitingOnUser | A waiting message is `blocked` exactly while the receiver is `needs-permission`, and `queued` otherwise. | The Messages tab shows the wrong reason a message waits. |
| same | MessageNeverAnswersPermission | Only the user, or the end of the turn, settles the receiver's permission request. | An agent message counts as the user's consent. |
| same | UserPromptNeverPreempted | A prompt the user sends to a session that is idle, closed or failed is never refused because a message took the turn; a message yields to a waiting user prompt. | The user's own prompt gets an error. |
| CommsDelivery | EveryMessageSettles | Every waiting message ends up `delivered` or `failed`. | A message waits forever. |
| CommsDelegation | DepthCapped | No session created through the tools is deeper than 2. | Delegation chains grow without bound. |
| CommsDelegation | OneResultPerCall | Each handoff or assign returns one tool result, and each assign sends at most one result message, also when a restart re-creates it. | The caller gets two answers. |
| CommsDelegation | HandoffReturnsAfterChildStops | A handoff returns only after its child's turn has ended. | A child keeps working after its caller gave up. |
| CommsDelegation | OnlyTheUserConsents | A child's permission is allowed only by the user; a caller's cancel only denies it. | A parent agent approves its child's actions. |
| CommsDelegation | AllowListHolds | Every `send_message` goes between a session and its parent or child. | Sessions message strangers. |
| CommsDelegation | EveryCallAnswers | Every tool call eventually returns unless a restart cut it (`lost`), and every assign eventually sends its result message, restart or not. | A caller waits forever. |
| durable.prop | the same promises, with every second send made through `sendFromUser` (the route behind the context menus) instead of `sendMessage` | NeverDuplicated, NeverDeliveredTwice (counted in the fake agent's own record of the prompts it got), OldestFirst, NeverLost and EveryMessageSettles on the real code after each restart and each re-apply and at the end. | |
| CommsStartup | AtMostLanesOpening | The startup pump opens at most `STARTUP_DELIVERY_LANES` (2) receivers' sessions at once. | A restart with many waiting receivers starts every agent and `session/load` at once. |
| CommsStartup | LaneHoldsOnlyAnOpening | A lane waits only while its receiver opens, never for a whole turn. | One long turn holds back every other receiver. |
| CommsStartup | EveryReceiverGetsItsMessage | Every receiver with a waiting message at startup gets it, also one that was busy when its lane came. | A message waits until the next restart. |
| all | NoDeadlock | The model never reaches a state with no step out. | |

`CommsDeliveryOpen` is `CommsDelivery` with `CONSTRAINT ReceiverStaysOpen`, meaning no `#open` is in flight. It was added while NeverLost and UserPromptNeverPreempted broke in the full model, so that they could still catch new bugs outside `#open`. It stays as a cheap smaller scope.

## Durable queue

The queue is the append log `<dataDir>/comms/messages.jsonl` (decisions DQ1 to DQ27). A delivery is final once the receiver's transcript holds a `user` event with `commsId`, written and fsynced before `session/prompt`. A restart settles every waiting message against the transcripts before it pumps anything. In the model, `logged` and `tx` are the two files, everything else is memory, and `ServerRestarts` may fire in any state, because a SIGKILL between two microtasks leaves the same files as one at the previous I/O step.

`CommsDelivery` also has the process memory that a re-apply keeps: `liveTranscript` (the in-memory transcript, counted when the write lands, because `SessionStore.appendDurably` publishes the event only then), `commsWrite` (the model variable, which holds what `SessionService.commsWrite` answers: `none`, `pending`, `written`, `failed`) and the ghost `writeFailed`. A re-apply keeps the queue too. `Comms.open({ previous })` takes the disposed instance's `MessageQueue`, so `q`, `delivering` (the receiver's claim in the queue) and `inflight` survive `Disable`. A delivery in flight finishes into the same queue, and its release tells whichever instance is enabled to pump. `Enable` may fire while that delivery still runs, which is the plugin host's 5 s teardown bound running out.

## Fixed findings

Both findings recorded by the first run are fixed. The design is a mailbox that holds a message for a receiver that is not ready. Akka's `Stash` (`unstashAll` when an actor finishes starting) and Akka's priority mailbox are the prior art. See docs/decisions.md, "Fix-comms-findings workstream".

1. **NeverLost.** A message to a session whose agent was being opened used to end `failed`.
   - Path A: the user prompts a closed session and a child messages it, so both `prompt` calls wait on `live.opening`. The user resumes first, so the message's `prompt` threw `session is running`.
   - Path B: `#open` had run `#attach` and was still awaiting `session/load`. `#ensureLive` returned at once because `live.adapter` was set, and `#transition(live, 'prompt')` threw `session is closed`.
   - The fix. `#ensureLive` waits on `live.opening` first, even when `live.adapter` is set. `Comms.#pump` calls `SessionService.promptIfIdle`, which returns `{ kind: 'deferred' }` instead of throwing when the receiver is not idle or failed after it is live. The message stays queued, and the next status change runs `#pump` again.
2. **UserPromptNeverPreempted.** The message's `prompt` used to win the turn, and the user's `POST /api/sessions/:id/prompt` was refused. Now `prompt` counts itself in `live.promptsWaiting` from its call until its turn starts, and `promptIfIdle` yields while the count is above zero, in whichever order the two resumed.

The model's `UserPrompts` action (`userBusy` is `live.promptsWaiting > 0`) stands for any prompt caller that runs in its own macrotask. That covers the server route and skill-review's inline review, which awaits a library snapshot before it prompts.

## Breaks

```sh
node .claude/skills/verify-mishu-formal-comms/scripts/breaks.ts [word...]
```

It runs the shared runner `scripts/verify/breaks.ts`. It applies one hand break at a time to the real code or to a model. Then it runs the vitest case or the single TLC rule that guards the break, restores the file in `finally`, and prints `RED`, `GREEN` or `MISSING`. It holds the exclusive lock `.scratch/breaks.lock`. It refuses to start while `git diff` shows changes in a file it breaks, and it checks that diff again at the end. A word filters breaks by name or guard. The table covers the durable-queue-2 fixes: the failed write, the `in-transcript` offer, the re-apply (the queue hand-over, child adoption and the late spawn's hand-over, the in-process close text, refresh, teardown, in-flight work), the unsaved event kept out of the transcript, the startup lanes and fsync (`MessageQueue.#makeDurable`, the one helper that fsyncs the log). It also has seven model breaks and two breaks of the property harness (`breakDisk`). The `EveryCallAnswers` break takes a few minutes. Run `git status` afterwards.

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

Sync commit: a9596d5 (paper-followups; all 30 verdicts matched). That commit added `SessionService.setWaitingAt` and one field in `#view` of `sessions.ts`; neither touches a status, a transition, a claim or a queue. Earlier: the durable-queue-2 branch after the re-apply hand-off (decisions DQ23 to DQ27): `Comms.open({ previous })` takes over the disposed instance's `MessageQueue`; a delivery claims its receiver there (`claim`, `release`), and `onReady` pumps the enabled instance after an enqueue or a release; a re-applied open skips claimed receivers and children its predecessor is still creating, and the predecessor hands such a child over through `#successor`; `SessionStore.appendDurably` publishes a comms user event only after its write and fsync. The models describe the durable queue: `promptIfIdle` with a `commsId` appends the user event, awaits `SessionStore.appendDurably` and then sends the prompt; `#pump` awaits a `failed` record before the next message; `Comms.open` settles waiting messages against the transcripts, fails messages to a gone receiver, re-creates lost assign results under a key, and then pumps; an assign stamps `endedAt` only after its result is on disk. Both models describe `plugins/agent-comms/src`, `plugins/acp-runtime/src/sessions.ts`, `status.ts` and `jsonl.ts`, and `apps/server/src/server.ts` at the sync commit.

Files: `plugins/agent-comms/src/comms.ts`, `queue.ts`, `team.ts`, `plugins/acp-runtime/src/sessions.ts`, `status.ts`, `jsonl.ts`, `apps/server/src/server.ts`. The property also runs `plugins/acp-runtime/src/store.ts` and `packages/acp-fake-agent`.

`CommsDelivery.tla`:

| Action | Code |
|---|---|
| `Step` | `status.ts` `LIVE_TRANSITIONS`, `nextStatus`; `sessions.ts` `SessionService.#transition` |
| `Deliverable`, `WaitingState`, `Refreshed`, `Oldest` | `team.ts` `isDeliverable`; `queue.ts` `waitingState`, `MessageQueue.refresh`, `MessageQueue.oldestWaiting` |
| a `PumpOn` item in `sync` | the `onStatus` listener that `Comms.#startPumping` installs (`refresh`, then `#pump`), and its `onReady` listener, which `MessageQueue.enqueue` and `MessageQueue.release` call |
| `SendMessage` | `comms.ts` `Comms.sendMessage` after `await this.#queue.enqueue`, which resolves once the `sent` record is written; `queue.ts` `MessageQueue.enqueue`, `#append`, `#makeDurable` |
| `Pump`, `EnsureLive` | `comms.ts` `Comms.#pump` up to `await this.#sessions.promptIfIdle`; `sessions.ts` `SessionService.promptIfIdle` up to `await this.#ensureLive`; `#ensureLive` (join `live.opening` first, then return if `live.adapter` is set, else start `#open`); `#open` up to its first await |
| `MessageOutcome` `already`, `write-failed` | `sessions.ts` `SessionService.promptIfIdle` after `await this.#ensureLive`: `commsWrite` answers `written` (return `in-transcript`) or `failed` (rethrow) before the status check |
| `TranscriptWriteFails`, `TurnFailsOnWrite`, `commsWrite` (the model variable, which holds what `SessionService.commsWrite` answers: `none`, `pending`, `written`, `failed`), `writeFailed` | `#writeCommsEventDurably`: `SessionStore.appendDurably` rejects (its `syncEvents` failed, and it publishes nothing of the held events), `#commsWrites` records `failed`, the `TranscriptWriteError` fails the turn through `#failTurn` and rejects `promptIfIdle`, and `#pump` catches it and awaits `markFailedDurably`; the two continuations run in either order |
| `Disable` | `POST /api/plugins/agent-comms/disable`: `PluginHost.disable`, the teardown `Promise.all([comms.dispose(), loopback.close()])`; `Comms.dispose` stops pumping (`#stopStatus`, `#stopReady`), waits for `#inFlight`, then for `MessageQueue.drained()`. The queue and its claims stay with the plugin's closure (`previous` in `index.ts`), so a delivery that outlives the bound keeps its claim and settles into the same queue |
| `Enable`, `ReappliedState`, `Owned` | `POST /api/plugins/agent-comms/enable`: `Comms.open({ previous })`, `#handOver`, then `#settleAgainstTranscripts('reapplied')`: no compaction; a claimed receiver is left to its owner (`Owned`); receiver-gone, `commsWrite` `written`, then `refresh` with each receiver's live status; then `#startPumping` |
| `MessagePromptResumes`, `MessageOutcome` | `sessions.ts` `SessionService.promptIfIdle` after `await this.#ensureLive`: it yields (`{ kind: 'deferred' }`) when `live.promptsWaiting > 0`, the adapter is null or the status is not `idle` or `failed`, and otherwise `#startTurn` up to `written`, the `#writeCommsEventDurably` promise (`SessionStore.appendDurably`, then `beforeCommsPrompt`) that the send and `#startTurn`'s own return both wait on (`flushMsg`) |
| `TranscriptFlushed`, `tx`, `liveTranscript` | `SessionStore.appendDurably` after `syncEvents`: the user event with `commsId` is on disk, and only now is it pushed to the in-memory transcript and its listeners, followed by any append held meanwhile |
| `PromptSent`, `started` | `#startTurn` after `written`: `beforeCommsPrompt` at the end of `#writeCommsEventDurably`, then `written.then(send)` sends `session/prompt`; `#startTurn` returns the turn after the same `written`, and `promptIfIdle` returns it as `started` |
| `PumpSettles` | `comms.ts` `Comms.#deliverOldest` after its await: `markDelivered` for a started turn, nothing for a yield, `markFailedDurably` for a throw (and `await` it: `outcome = "awaiting-log"`), then `MessageQueue.release`, whose `onReady` listener runs the next `#pump` of the enabled instance |
| `LogWritten`, `logged`, `unlogged` | `queue.ts` `MessageQueue.#append`: the `appendFile` of a `delivered` or `failed` record completing in the write chain; for an awaited failure, `#pump` resuming after it |
| `ServerRestarts`, `Recovered` | a SIGKILL, then `Comms.open`: `MessageQueue.open` (`readJsonlCuttingTornTail`, `#apply`), then `#settleAgainstTranscripts` (`compact`, the interrupted delegations, the settle loop with `RECEIVER_GONE` and the `commsId` lookup in `SessionService.events`), then `#startPumping` (the `onStatus` listener, the startup `#pump` of each receiver); `SessionService`'s constructor makes every session `closed` |
| `UserPrompts` | `server.ts` route `POST /api/sessions/:id/prompt` to `SessionService.prompt` up to `await this.#ensureLive`, which has already done `live.promptsWaiting += 1` |
| `UserPromptResumes` | `SessionService.prompt` after `await this.#ensureLive` for the user's call: `#startTurn` through `session/prompt`, then `promptsWaiting -= 1`. A user prompt has no `commsId`, so `written` is null and the awaits between the send and the decrement settle without I/O. A continuation that runs between them sees the status `running`, as it would after the decrement, so the step stays one |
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
| `ChildCreated`, `adopted`, `staleSpawns` | `#spawn` after `create`: `lastSeq`, `prompt(child)`, the `done` wrapper; `handoff` starting its race; `assign` returning `ok`. A spawn that ends after its instance was disposed (`staleSpawns`) hands the child to the enabled instance: `#adoptOnLiveInstance` follows `#successor` to it, and it settles or watches the child (`adopted`). A stale handoff is `lost`: its loopback server closed |
| `ChildCreateFails` | `#spawn`'s `catch`: it ends the delegation of a child that was created but not prompted, then refuses a `SessionError` |
| `ChildTurnEnds`, `ChildTurnFails`, `Settle` | the child's `#finishTurn` or `#failTurn`; `handoff`'s `Promise.race` continuation and `#resultOf`; `assign`'s `turn.done.then` and `await this.#queue.enqueue` with the key `result:<childId>`, or the `#watchChild` listener of the instance that adopted it |
| `EndStamped`, `endedDisk` | `assign`'s `endDelegation` after the result is written, and the session file write it queues |
| `ServerRestarts` | a SIGKILL, then `Comms.#settleAgainstTranscripts`: each `closed` session with an unended delegation; for an assign, `MessageQueue.enqueue` with the key (ignored when the key is in the fold), then `endDelegation`. A handoff in flight is `lost`: its caller's tool call died with the server |
| `Disable`, `Enable` | the plugin teardown and `Comms.open({ previous })` inside one server. `Comms.dispose` waits for in-flight spawns, bounded by the host's 5 s teardown, so a call may still be `creating` at `Disable`. An old assign continuation returns once disposed, and its result write in flight lands. A handoff in flight is `lost`: the loopback server closed under its caller. At `Enable`, `#settleAgainstTranscripts('reapplied')` skips a child with no user event (its spawn is still creating it), and `#adoptOnLiveInstance` settles a child whose turn end is in its transcript (`delegatedTurn`, then `#resultOf`, also for a closed child), gives a closed child with no turn end the text "closed before it answered", and `#watchChild` subscribes to one still working |
| `HandoffStopsWaiting` | `handoff`'s timer or abort listener; `SessionService.cancel` up to `await notify` |
| `CancelSent` | `handoff` after `await this.#sessions.cancel`, then `await turn.done` |
| `ChildAsksPermission`, `UserAnswersChild` | the child's `#onPermission`, `answerPermission` |
| `SendMessage`, `CallerAndChildren` | `Comms.sendMessage`, `#allow`; `team.ts` `callerAndChildren` |

`CommsStartup.tla`:

| Action | Code |
|---|---|
| `pumpOrder`, `LaneTakes` | `comms.ts` `Comms.#startPumping`: `receivers` (each receiver with a waiting message), and `lane`, which shifts the next receiver and awaits `#pump`; `Math.min(STARTUP_DELIVERY_LANES, receivers.length)` lanes start |
| `claimed`, `StartsTurn` | `#deliverOldest`: `MessageQueue.claim`, `promptIfIdle` resolving `started` once the turn starts (not when it ends), `markDelivered`, `release` |
| `OpenDone` | `promptIfIdle` after `await this.#ensureLive` for a closed session (`#open`, `session/load`) |
| `TurnEnds`, `StatusPump` | the receiver's turn end and the `onStatus` listener's `#pump`, which delivers a message the lane deferred because its receiver was busy |

## Bounds and assumptions

- `CommsDelivery` has one receiver, `N = 2` messages, `MaxUser = 2` user prompts and `MaxRestarts = 2`, with permission requests, turn failures and agent exits that can repeat. It has about 70,000 states (about 8,900 for `CommsDeliveryOpen`).
- `CommsDelegation` has `K = 4` sessions, the root plus three, and `MaxRestarts = 1`. Each session makes at most one tool call, so the depth cap leaves at most three live sessions and `K = 3` gives the same state space. It has about 154,000 states.
- `CommsDelivery` adds `MaxReapplies = 1` and `MaxWriteFails = 1`: about 561,000 states (about 44,000 for `CommsDeliveryOpen`). `CommsDelegation` adds `MaxReapplies = 1` and a spawn that outlives `Disable`: about 598,000 states.
- `CommsStartup` has `R = 3` receivers, each with one waiting message, some busy at startup, every order of the startup list, and `StartupLanes = 2` of `MaxLaneSlots = 3`: about 2,300 states.
- `durable.prop.ts` has a root and two children, scripts of 3 to 14 commands (send, busy turn, wait, crash, re-apply with or without waiting for the old dispose, a transcript file that is read-only until the next restart), checked after every wait, re-apply and restart on one snapshot read after the agent's files, crashes that drop up to three trailing settle records and may tear the last line, and deleted sessions. It never loses a `sent` record, since the sender is answered only after that write.
- A restart loses no completed write. A `sent` or `failed` record and the comms user event are fsynced before Mishu answers or prompts (DQ19); a `delivered` record is not, because the transcript decides it.
- Every agent turn eventually ends. That includes a turn cancelled by `session/cancel`, because ACP requires a reply to the cancelled prompt. This is strong fairness on turn end in both models. An agent that ignores a cancel holds a handoff past its timeout, and the models do not check that case.
- The user eventually answers a permission request.

## Not covered

Message text and framing; `#resultOf`'s mapping of error events (tests cover it); the loopback MCP server and its Host and Origin checks; compaction (`durable.test.ts` covers it); fsync, which no model or property can observe (a test counts the syncs); parallel tool calls from one session; a user cancel aimed at the receiver of messages, also inside the flush window; and more than one receiver at a time in the TLA+ model (the property has three).
