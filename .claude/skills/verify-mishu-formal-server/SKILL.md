---
name: verify-mishu-formal-server
description: Use after any change to Mishu's session event log, SSE stream or permission flow (apps/server/src/sse.ts or server.ts, plugins/acp-runtime/src/store.ts, the turn and permission code in sessions.ts, status.ts, packages/protocol/src/cursor.ts). Model-checks SSE resume across cuts, reloads, crashes and restarts, crash recovery of the event file, and the permission lifecycle with TLA+ (TLC), and runs fast-check properties on the real store and HTTP server. One command, about 15 s.
---

# Verify Mishu's server formally

Tests check the cases someone wrote down. This check covers every order of steps inside a small model, and many random step sequences on the real code. It guards four promises:

1. **SSE resume.** A browser that reconnects with its last event id, also after a server restart, gets every later event once and in order, never one from before its cursor, and gets `reset` when its cursor cannot be served. If this breaks, the chat shows duplicated, missing or foreign messages.
2. **Crash recovery.** A crash or restart reopens every session with a prefix of its log. A damaged line inside the file is shown as one marker that keeps its seq, and every other event keeps its position; the session always opens. If this breaks, a session and its whole history vanish from the list, or a client's seq numbers shift.
3. **Permission lifecycle.** Each request is resolved at most once, one prompt runs at a time, and no request stays open after its turn ends, for any reason. Stop closes the turn at once: the status is idle right after it, every pending request is resolved, and from the closing status event of a stopped turn until the next prompt no turn output event is appended (the agent's late updates are dropped, a late permission request is answered cancelled with no event). A new prompt waits until the agent has answered the stopped one. If this breaks, an approval card hangs forever, Stop does not stop, or text from a turn the user stopped keeps appearing in the chat.
4. **Sign-in gate.** With a password, a request is let through only when it carries a live session cookie and its Host and Origin fit; the only public routes are `GET /login`, `POST /login`, `GET /healthz`, `GET /api/auth/status` and `POST /api/auth/logout`; `X-Forwarded-Proto` and `X-Forwarded-For` from a peer that is not a trusted proxy change nothing. If this breaks, a stranger on the network, or a malicious page in the user's browser, can run agents as the user.

## Run

```bash
npm run verify:formal:server                 # every property, about 15 s
npm run verify:formal:server -- --mutants    # also proves each property can fail, about 30 s
```

Needs node 24+, java 11+ (`scripts/verify/formal/tlc.sh` pins tla2tools 1.7.4 by sha256 and caches it in `~/.cache/mishu-formal`). Logs go to `.work/verify-evidence/formal-server/<timestamp>/` in the main checkout (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`). `MISHU_FORMAL_RUNS` (default 150) and `MISHU_FORMAL_SEED` steer the fast-check runs. TLC's RMI port binds loopback only and a watcher stops the run if it does not; the details are in `verify-mishu-formal-shell`.

Each line reads `ok` or `MISMATCH`, the check, and its outcome. The run exits 0 only when every outcome is the expected one. Every check expects `pass`, every mutant expects its one failing property. When the code has a defect the checks cannot yet pass: add its own config (`<Spec>.Fn.cfg`) and an expected `fail (...)` line in `run.sh`, so the rest stays a usable regression check, and list it under Known findings.

## The checks

All files are in `scripts/verify/formal/server/`.

| Check | What it runs | Properties |
|---|---|---|
| `ServerEvents` | TLC on `ServerEvents.tla` with `ServerEvents.cfg` | `GapFree`, `OneEpoch`, `Agrees`, `CaughtUp`, `OneMarkerPerCorruption`, `RestartKeepsPrefix` |
| `PermissionLifecycle` | TLC on `PermissionLifecycle.tla`, agent may drop its requests once cancelled | `AnsweredAtMostOnce`, `OnePromptAtATime`, `StatusShowsPending`, `NoneLeftPending`, `StopEndsTurn`, `StoppedIsIdleAtOnce`, `NoOutputAfterStop`, `NextPromptStarts` |
| `PermissionCooperative` | agent always waits for its answers | the same eight |
| `resume.prop` | fast-check, real `createMishuServer`, `SessionStore`, `serveEvents` over HTTP, a browser stand-in | `GapFree`, `OneEpoch`, `Agrees`, `CaughtUp` |
| `gate.prop` | fast-check on the real `judge` (`apps/server/src/auth/gate.ts`) against an oracle written without it: random method, path, Host, Origin, cookie name and value, peer, `X-Forwarded-*`, `Accept` and public URL set; then the real `createMishuServer` with a password over HTTP | `OnlyPublicRoutesAreOpen` (the verdict equals the oracle's), `ForwardedHeadersNeedATrustedPeer`, `ClientIsRightMostUntrustedHop`, `RealServerAgreesWithTheOracle` |
| `survives.prop` | fast-check, real `SessionStore` on real files, crashes cut the file at a random byte, `corrupt` overwrites one line | `RestartKeepsPrefix` (a damaged line shows as `error`, seq stays `1..N`), the session is listed |

The `--mutants` run copies a spec with one change (`mutate.ts`, which refuses unless the text occurs exactly once) and checks it against the one property that change should break. `torn-tail-kept` puts F1 back, `damaged-line-dropped` puts back the old behaviour of skipping a damaged line (every later record moves up), `damaged-line-uncounted` lets a marker appear without a corruption, and the Stop mutants below put F2 and F3 back; each must fail its property, which shows the checks can still see those defects. `live-ensured-before-stopped-awaited` puts the old order of S2 back in the model (`PromptCall` no longer waits for the stopped prompt, so the session can be closed after it was ensured live) and expects `NextPromptStarts` to fail, which shows that property is not vacuous. The Stop mutants: `late-request-stored` and `late-request-appended` store a request that arrives after Stop (`StopEndsTurn`, `NoOutputAfterStop`), `late-update-appended` stops dropping the agent's late updates (`NoOutputAfterStop`), `stop-keeps-pending` makes Stop leave requests pending (`NoneLeftPending`), `stop-leaves-turn-running` and `stop-not-idle-at-once` make Stop leave the status running (`StopEndsTurn`, `StoppedIsIdleAtOnce`), and `prompt-before-stopped-answered` lets a prompt be called and start while the stopped one is unanswered (`OnePromptAtATime`).

`node .claude/skills/verify-mishu-formal-server/scripts/breaks-gate.ts` breaks 12 lines of the gate one at a time (skip the Host check, skip the Origin check, believe `X-Forwarded-Proto` from any peer, accept any cookie value, make every path under `/login` public, and so on) and expects `gate.prop` to go red for each. It needs a clean `git diff` of the files it touches.

## Known findings

All fixed:

- **S2 (fixed). A prompt sent right after a Stop on an agent whose session is closed on Stop failed with "session has no live agent".** For an agent in `KEEPS_COMMANDS_AFTER_CANCEL` (codex) with a command running, the end of the turn closes the agent session when the agent answers the stopped prompt (`#closeAgentSession` sets `live.adapter = null` and the status to `closed`). `prompt()` ran `#ensureLive` first (the adapter was still there, so it did not reopen), then `#awaitStoppedPrompt`, which returned once the close was done, and then `#startTurn`, which threw `conflict` because the adapter was gone. Fixed in `plugins/acp-runtime/src/sessions.ts` (commit `c14518d`): `prompt()` now runs `#awaitStoppedPrompt` first and `#ensureLive` after it, so a prompt cannot start on a session whose agent the Stop closed; the test `starts a prompt typed while Stop is still closing the agent session` in `plugins/acp-runtime/test/sessions.test.ts` holds it on the real code. `promptIfIdle` was always safe (it defers). The model holds it with `NextPromptStarts` (a prompt that leaves the waiting state starts running), checked in `PermissionLifecycle` and `PermissionCooperative`; it was found with `PromptCall`, `PromptStart`, `PromptRefused` (one `prompt()` call split at its awaits) and the nondeterministic close in `DeliverDone`. The mutant `live-ensured-before-stopped-awaited` restores the old order and must make `NextPromptStarts` fail.
- **S1. A Stop left the turn running until the agent answered, and late updates were appended.** Before the stop-button change, `cancel` only set `stopRequested` and sent `session/cancel`; the status stayed `running` and the transcript stayed open until the agent answered `session/prompt`, and every `session/update` the agent still sent (text, thought, tool, plan) was appended after the Stop. Now `cancel` calls `#closeTurn` at once (permissions resolved, status event `idle` with stopReason `cancelled`) and marks the prompt stopped; `#onUpdate` drops every update except `config_option_update` and `current_mode_update` while the prompt is stopped; `#onPermission` answers cancelled; `#finishTurn` and `#failTurn` do nothing for a stopped prompt; `prompt()` waits for the stopped prompt (10 s grace, then a conflict). The model was rewritten for this (see the coverage record); `NoOutputAfterStop` and `StoppedIsIdleAtOnce` state the new promises, and the old model's `StopEndsTurn` (turn ends when the agent answers) is now a weaker statement that the new model also satisfies.

- **R3. A damaged line before the tail dropped the whole session.** Fixed in the store-recover workstream: `recoverEvents` replaces each unparsable line with an `error` marker that takes the line's seq, saves the original as `<id>.events.jsonl.corrupt-<timestamp>` first, rewrites the file with the marker, and reports once through `onProblem` (decision SRC1 in `docs/decisions.md`: LevelDB reports and skips, etcd copies to `.broken` before repair, journald renames a corrupt file aside). The model's `Restart` may corrupt one whole line (`MaxCorruptions = 1`) and `Repair` turns it into `Marker`.
- **F1. A torn last line plus one more append lost the session.** `SessionStore.open` dropped an unparsable last line of `<id>.events.jsonl` but left it in the file; the next `appendFile` glued onto it and the next `open` skipped the session. Fixed in the fix-server-findings workstream: `recoverEvents` counts a record only once its newline is on disk and truncates what follows the last newline before anything appends (Kafka `LogSegment.recover` truncates to the last valid entry; LevelDB's log reader and the SQLite WAL end the log at the last valid record; sources in `docs/decisions.md`, FS-F1). The model's `Restart` keeps only whole lines.
- **F2 and F3. A permission request that crossed Stop stayed open, or kept the turn from ending.** `#onPermission` answers cancelled at once when the prompt is stopped, and `#settlePermissions` resolves every pending request when the turn closes (`#closeTurn`, which `cancel`, `#finishTurn` and `#failTurn` use). The model's `DeliverPerm` does the first (`~stoppedThisTurn`, and now also the status, which Stop has already made idle) and `Cancel`, `DeliverDone` and `DeliverGone` the second. Since S1 the old mutant `late-request-stored-and-kept` (a stored request that `DeliverDone` then fails to resolve) cannot be reached any more: a stopped prompt's `done` changes nothing, so the equivalent guarantee is checked by `stop-keeps-pending`.

The models show the crossing is reachable under what ACP allows an agent to do. Whether a given real agent drops or keeps waiting on such a request is not checked here. The fake agent reproduces it deterministically with the prompt `ask after-stop wait` or `ask after-stop abandon`.

## Read a result

A TLC failure log, under the evidence dir, prints the shortest path from the initial state to the violation. Read it with the pstack `/statechart` skill, which tells that path in plain words, and for a pass draws how the system moves between states. A fast-check failure prints the shrunk command list (for example `[append, crash keepPermille 5, append, restart]`) and the assertion that failed; rerun one case with `MISHU_FORMAL_SEED=<seed>`.

Before you call it a bug, walk the path against the code:

- Find the function behind each action in the coverage record below. If a step does something the function cannot do, or two steps that the code runs inside one synchronous stretch are split, it is a modeling error: fix the spec, not the property.
- An agent step is a real bug only if ACP allows the agent to do it. Messages on one stdio pipe arrive in order, so a path where the agent reads a later message first is a modeling error.
- A fast-check failure runs the real code, so it is real unless the harness (`harness.ts`, the `Browser` class in `resume.prop.ts`) is wrong. The harness stands in for the browser's EventSource and for a crash.

## Coverage record

Sync commit: `82b6284` (the models were rechecked against `recoverEvents`, `saveCopy`, `cancel`, `#closeTurn`, `#finishTurn`, `#failTurn`, `#onUpdate`, `#awaitStoppedPrompt`, `prompt`, `#closeAgentSession`, `#onPermission` and `#settlePermissions`). At that commit the verification describes these functions. When any of them changes, rerun this skill, recheck the coverage record below, and move the sync commit only after the run matches and the record still holds.

| Code | Checked by |
|---|---|
| `apps/server/src/sse.ts`: `serveEvents`, `startOf`, `eventFrame`, `namedFrame` | ServerEvents `Connect`, `Receive`, `Cut`; `resume.prop` |
| `apps/server/src/server.ts`: `createMishuServer` (`newEpoch`, the `/api/sessions/:id/events` route and its snapshot plus subscribe) | ServerEvents `Connect`, `Restart`; `resume.prop` |
| `packages/protocol/src/cursor.ts`: `resolveCursor`, `parseCursor`, `formatCursor`, `newEpoch` | ServerEvents `Start`; `resume.prop` |
| `plugins/acp-runtime/src/store.ts`: `SessionStore.open`, `recoverEvents` (truncates the torn tail, replaces a damaged line by a marker, `saveCopy`), `append`, `subscribe`, `#enqueue`, `flush` | ServerEvents `StoreAppend`, `Write`, `Restart` (with `Repair`); `survives.prop`, `resume.prop` |
| `plugins/acp-runtime/src/sessions.ts`: `prompt`, `promptIfIdle`, `#startTurn`, `#awaitStoppedPrompt` | PermissionLifecycle `PromptCall` (`~stoppedThisTurn`: `#awaitStoppedPrompt` returned because the stopped prompt was answered, then `#ensureLive`: a closed session is reopened to idle; this order is S2's fix), `PromptStart` (idle or failed; `#startTurn`; appends the `opened` event) and `PromptRefused` (`#startTurn` finds no adapter and throws `conflict`; unreachable now, since the session is ensured live right before, and kept so `NextPromptStarts` would see the old order come back). The model has no step for the 10 s grace: a `prompt()` that times out changes nothing and `promptIfIdle` returns `deferred`, the same as `PromptStart` not being enabled |
| `sessions.ts`: `cancel`, `#closeTurn` | `Cancel` (`stoppedThisTurn` is `prompt.stopped`; one step: pending resolved, `closedStopped` status event, status idle, then answers and `session/cancel` to the agent; the `onStop` listeners run before it and are not modeled) |
| `sessions.ts`: `#onUpdate` (the `SURVIVES_STOP` gate) | `AgentStreams`, `DeliverUpdate` (an update appends an `output` event unless the prompt is stopped; `config_option_update` and `current_mode_update` are not turn output and are not modeled) |
| `sessions.ts`: `#onUpdate` after the turn closed (`#settleLateText`, a 150 ms timer that closes a message the agent sent after `idle`) | not modeled: it appends an `assistant` event for a message that is already open, changes no status and no permission; covered by `sessions.test.ts` and `subagents.sh` |
| `sessions.ts`: `#onPermission` | `DeliverPerm` (busy and not stopped: pending, `permission.request`, `needs-permission`; otherwise answered cancelled with no event; after a Stop the status is already idle, so the `stopped` test is a second guard the model cannot tell apart from the status test) |
| `sessions.ts`: `answerPermission`, `#resolvePermission` | `Answer`, `ResolveAll` |
| `sessions.ts`: `#finishTurn`, `#settlePermissions` | `DeliverDone` (not stopped: resolves every pending request, then idle; stopped: changes nothing, or closes the agent session so the status becomes closed, and the answer ends the prompt so the next `PromptStart` is allowed) |
| `sessions.ts`: `#closeAgentSession`, `Prompt.closesAgentSession` | `DeliverDone` of a stopped prompt, the choice of `closed` (the model does not know which agent kind closes; either may happen) |
| `sessions.ts`: `#failTurn` (with the stopped prompt), `#adapterLost`, `#explainFailure` | `DeliverGone` (resolves every pending request, then failed; a stopped prompt whose agent dies leaves the status idle, which `#adapterLost` turns into closed, and the prompt ends) |
| `plugins/acp-runtime/src/adapter.ts`: `lostReason`, the `requestPermission` handler | PermissionLifecycle `DeliverGone`, `DeliverPerm` |
| `plugins/acp-runtime/src/status.ts`: `LIVE_TRANSITIONS`, `nextStatus` | PermissionLifecycle `status` |
| `apps/web/src/conversation/reducer.ts`: `reset` | ServerEvents `Receive` |
| `apps/web/src/state/useConversation.ts` and `openEvents` in `apps/web/src/api/client.ts`: a tab that returns, or a persisted `pageshow`, reopens the stream with `?after=<last id>` and keeps its state | ServerEvents `Cut` then `Connect` with `lastId` kept (not `Reload`); the client side is checked by `verify-mishu-formal-web` `stream.prop.tsx` |
| `apps/server/src/auth/gate.ts`: `judge`, `publicRoute`, `clientAddress`, `safeTarget` | `gate.prop` |
| `apps/server/src/auth/index.ts`: `AuthGate.handle`, `apps/server/src/server.ts`: the request and upgrade handlers that call it | `gate.prop` (`RealServerAgreesWithTheOracle`) |

## Bounds and assumptions

- ServerEvents: 5 appends, 4 server lifetimes, at most one damaged line, one session, one browser; about 400 000 distinct states. PermissionLifecycle: 3 permission requests, 2 prompts, 2 agent updates, one Stop per turn; the agent may send a request or an update before and after it reads the cancel (until it answers); 331 000 distinct states.
- An epoch is 4 random bytes; the model treats each restart's epoch as new (a repeat has odds of 1 in 2^32).
- A crash may tear the write at the head of the queue. The model does not cover a torn line that happens to be valid JSON without its newline, a corrupt `<id>.json`, a full disk, or two lines glued into one by a lost newline (the code writes one marker for both, so the next seq is higher by one; the model has one record per line). A crash between the backup copy and the rewrite leaves the original file untouched and the next open repairs it again, with a second backup; the model does not split the repair in two steps.
- Not covered: the `onStop` listeners, the `session/close` request itself (it may fail, then the status stays idle, which is the other branch of the choice), the `malformed` cursor reason, the 16 MiB backlog cut as such (it is one more `Cut`), heartbeats, more than one session or browser, the tool rows `UpdateMapper` closes at turn end, replay on `session/load`, and side turns.
