---
name: verify-mishu-formal-server
description: Use after any change to Mishu's session event log, SSE stream or permission flow (apps/server/src/sse.ts or server.ts, plugins/acp-runtime/src/store.ts, the turn and permission code in sessions.ts, status.ts, packages/protocol/src/cursor.ts). Model-checks SSE resume across cuts, reloads, crashes and restarts, crash recovery of the event file, and the permission lifecycle with TLA+ (TLC), and runs fast-check properties on the real store and HTTP server. One command, about 15 s.
---

# Verify Mishu's server formally

Tests check the cases someone wrote down. This check covers every order of steps inside a small model, and many random step sequences on the real code. It guards three promises:

1. **SSE resume.** A browser that reconnects with its last event id, also after a server restart, gets every later event once and in order, never one from before its cursor, and gets `reset` when its cursor cannot be served. If this breaks, the chat shows duplicated, missing or foreign messages.
2. **Crash recovery.** A crash or restart reopens every session with a prefix of its log. If this breaks, a session and its whole history vanish from the list.
3. **Permission lifecycle.** Each request is resolved at most once, one prompt runs at a time, and no request stays open after its turn ends; stop ends the turn without the user answering anything. If this breaks, an approval card hangs forever or Stop does not stop.

## Run

```bash
npm run verify:formal:server                 # every property, about 15 s
npm run verify:formal:server -- --mutants    # also proves each property can fail, about 30 s
```

Needs node 24+, java 11+ (`scripts/verify/formal/tlc.sh` pins tla2tools 1.7.4 by sha256 and caches it in `~/.cache/mishu-formal`). Logs go to `.work/verify-evidence/formal-server/<timestamp>/` in the main checkout (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`). `MISHU_FORMAL_RUNS` (default 150) and `MISHU_FORMAL_SEED` steer the fast-check runs.

Each line reads `ok` or `MISMATCH`, the check, and its outcome. The run exits 0 only when every outcome is the expected one. Today the expected outcomes include three known findings (F1 to F3 below), which fail on purpose. A known finding that starts to pass also shows `MISMATCH`: the code was fixed, so change its expectation in `run.sh` to `pass`, fold its config into the main one, and update the findings here and in `docs/decisions.md`.

## The checks

All files are in `scripts/verify/formal/server/`.

| Check | What it runs | Properties |
|---|---|---|
| `ServerEvents` | TLC on `ServerEvents.tla` with `ServerEvents.cfg` | `GapFree`, `OneEpoch`, `Agrees`, `CaughtUp`, `RestartKeepsPrefix` |
| `ServerEvents F1` | same spec, `ServerEvents.F1.cfg` | `SessionSurvives` |
| `PermissionLifecycle` | TLC on `PermissionLifecycle.tla`, agent may drop its requests once cancelled | `AnsweredAtMostOnce`, `OnePromptAtATime`, `StopEndsTurn` |
| `PermissionLifecycle F2` | same agent, `PermissionLifecycle.F2.cfg` | `NoneLeftPending`, `StatusShowsPending` |
| `PermissionCooperative` | agent always waits for its answers | all five invariants |
| `PermissionCooperative F3` | same agent, `PermissionCooperative.F3.cfg` | `StopEndsTurn` |
| `resume.prop` | fast-check, real `createMishuServer`, `SessionStore`, `serveEvents` over HTTP, a browser stand-in | `GapFree`, `OneEpoch`, `Agrees`, `CaughtUp` |
| `survives.prop F1` | fast-check, real `SessionStore` on real files, crashes cut the file at a random byte | `SessionSurvives`, `RestartKeepsPrefix` |

The `--mutants` run copies a spec with one change (`mutate.ts`, which refuses unless the text occurs exactly once) and checks it against the one property that change should break. `fix-torn-tail` and `fix-late-requests` are fixes for F1 to F3 and must pass.

## Known findings

- **F1. A torn last line plus one more append loses the session.** `SessionStore.open` drops an unparsable last line of `<id>.events.jsonl` but leaves it in the file. The next `appendFile` glues the new line onto it, so that line is now in the middle and does not parse. The next `open` skips the whole session. Shortest run (TLC and fast-check agree): append events, the process dies while the write is half done, restart, append one event, restart. The session is gone from `GET /api/sessions` and its events stream answers 404.
- **F2. A permission request that crosses Stop on the pipe stays open forever.** `cancel` resolves only the requests already in `live.pending`. A request the agent sent before it read `session/cancel` arrives afterwards; `#onPermission` adds it, the session shows `needs-permission`. If the agent then ends the turn without waiting for that answer, `#finishTurn` moves to `idle` and leaves the request in `live.pending`. The card stays open, no `permission.resolved` is ever written, and the next prompt runs `running` with a stale request in `pending`.
- **F3. Stop does not stop when such a request crosses it.** Same crossing with an agent that keeps waiting for its answer: the turn stays `needs-permission` until the user answers or presses Stop again.

The models show each of these is reachable under what ACP allows an agent to do. Whether a given real agent drops or keeps waiting on such a request is not checked here.

## Read a result

A TLC failure log, under the evidence dir, prints the shortest path from the initial state to the violation. Read it with the pstack `/statechart` skill, which tells that path in plain words, and for a pass draws how the system moves between states. A fast-check failure prints the shrunk command list (for example `[append, crash keepPermille 5, append, restart]`) and the assertion that failed; rerun one case with `MISHU_FORMAL_SEED=<seed>`.

Before you call it a bug, walk the path against the code:

- Find the function behind each action in the coverage record below. If a step does something the function cannot do, or two steps that the code runs inside one synchronous stretch are split, it is a modeling error: fix the spec, not the property.
- An agent step is a real bug only if ACP allows the agent to do it. Messages on one stdio pipe arrive in order, so a path where the agent reads a later message first is a modeling error.
- A fast-check failure runs the real code, so it is real unless the harness (`harness.ts`, the `Browser` class in `resume.prop.ts`) is wrong. The harness stands in for the browser's EventSource and for a crash.

## Coverage record

Sync commit: `a47cf5a` (main, the sicko-followup merge; `exitedSoon` became `lostReason` and `parseStoredSession` lost its old-shape migration, and the model was rechecked against both). At that commit the verification describes these functions. When any of them changes, rerun this skill, recheck the coverage record below, and move the sync commit only after the run matches and the record still holds.

| Code | Checked by |
|---|---|
| `apps/server/src/sse.ts`: `serveEvents`, `startOf`, `eventFrame`, `namedFrame` | ServerEvents `Connect`, `Receive`, `Cut`; `resume.prop` |
| `apps/server/src/server.ts`: `createMishuServer` (`newEpoch`, the `/api/sessions/:id/events` route and its snapshot plus subscribe) | ServerEvents `Connect`, `Restart`; `resume.prop` |
| `packages/protocol/src/cursor.ts`: `resolveCursor`, `parseCursor`, `formatCursor`, `newEpoch` | ServerEvents `Start`; `resume.prop` |
| `plugins/acp-runtime/src/store.ts`: `SessionStore.open`, `parseEvents`, `append`, `subscribe`, `#enqueue`, `flush` | ServerEvents `StoreAppend`, `Write`, `Restart`, `Reopen`; `survives.prop`, `resume.prop` |
| `plugins/acp-runtime/src/sessions.ts`: `prompt`, `cancel`, `answerPermission`, `#onPermission`, `#resolvePermission`, `#finishTurn`, `#failTurn`, `#adapterLost` | PermissionLifecycle |
| `plugins/acp-runtime/src/adapter.ts`: `lostReason`, the `requestPermission` handler | PermissionLifecycle `DeliverGone`, `DeliverPerm` |
| `plugins/acp-runtime/src/status.ts`: `LIVE_TRANSITIONS`, `nextStatus` | PermissionLifecycle `status` |
| `apps/web/src/conversation/reducer.ts`: `reset` | ServerEvents `Receive` |

## Bounds and assumptions

- ServerEvents: 5 appends, 4 server lifetimes, one session, one browser; about 160 000 distinct states. PermissionLifecycle: 3 permission requests, 2 prompts, one Stop per turn.
- An epoch is 4 random bytes; the model treats each restart's epoch as new (a repeat has odds of 1 in 2^32).
- A crash may tear the write at the head of the queue. The model does not cover a torn line that happens to be valid JSON without its newline, a corrupt `<id>.json`, or a full disk.
- Not covered: the `malformed` cursor reason, the 16 MiB backlog cut as such (it is one more `Cut`), heartbeats, more than one session or browser, the tool rows `UpdateMapper` closes at turn end, replay on `session/load`, and side turns.
