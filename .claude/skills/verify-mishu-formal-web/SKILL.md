---
name: verify-mishu-formal-web
description: Property-check the Mishu web client's transcript and event stream with fast-check on the real code. Covers the conversation reducer, derive and reviews helpers, the useConversation hook with the HTTP client's openEvents, and the acp-runtime UpdateMapper that feeds them. Use after any change to apps/web/src/conversation, apps/web/src/state/useConversation.ts, openEvents in apps/web/src/api/client.ts, plugins/acp-runtime/src/mapper.ts, the turn and load code in plugins/acp-runtime/src/sessions.ts, SessionStore.append, or apps/server/src/sse.ts.
---

# Formal check of the web transcript and event stream

The web client shows a session as a fold of server events. A bug here shows a user text twice, joins two answers into one block, loses an event after a reconnect, or leaves the "working" row up after the turn is over. Example tests reach only the orders someone wrote down. This check runs the real code on every generated event sequence, up to the bounds below.

## Run

```bash
npm run verify:formal:web
```

It takes about 8 s. It runs vitest with `apps/web/test/formal/vitest.config.ts` and fast-check 4.10.2 (pinned in `apps/web/package.json`). `npm test` does not run these files (`*.prop.ts`, `*.prop.tsx`).

## The properties

`apps/web/test/formal/transcript.prop.ts`. The generator writes an ACP agent script: turns of message and thought chunks, tool calls and updates in any order, and an outcome of `end_turn`, `cancelled` or a failed prompt. Some turns can have a server restart before them; the agent then replays the whole history through `session/load` with the original ids. `server-log.ts` runs the script through the real `UpdateMapper` and appends the drafts the way `SessionService` does. The real `conversationReducer` then folds the log.

1. **Transcript integrity**, once per agent shape (ids or no ids on messages and thoughts, messages interleaved or not, restarts or not). At every event, each assistant or reasoning block shows a prefix of one message the agent said. At the end, each message and thought is shown exactly once with its chunks joined in order, each prompt once, and each tool call once.
2. **Tool rows settle.** After every turn end, no tool row is `pending` or `in_progress` (`isRunning` in derive.ts).
3. **Turn end shows idle.** After every turn end, `run.state` is `idle` and no block is `streaming`.
4. **Review timeline.** `withReviews` keeps every block in order and places every review entry exactly once.

`apps/web/test/formal/stream.prop.tsx` (jsdom). It drives the real `useConversation` hook with the real `createHttpApi().openEvents`, under React StrictMode on and off. `FakeEventSource` plays the browser: a reconnect sends `Last-Event-ID`, nothing is dispatched after `close()`, and a frozen page dispatches nothing. `framesFor` plays `serveEvents`: it uses the real `resolveCursor`, sends `reset` for a stale epoch or an out-of-range cursor, and ends with `synced`. The commands are: append events to `s1` or `s2`, deliver some frames, drop the connection (optionally repeating the boundary event), restart the server (losing up to 3 events not yet flushed to disk), pagehide, persisted pageshow, and switch the session.

5. **Stream lifecycle.** After every command, at most one stream is open. It is for the shown session, and no stream is open while the page is hidden or no session is shown. The view equals the session's log applied once, in order, up to `lastSeq`. Before a reset arrives, the log can be one the server lost in a crash. At the end, the view is caught up, `synced`, and equal to the server's log, and unmount closes the stream.

## Known findings (red on purpose)

These five tests fail on the code at the sync commit. Each is a real defect, not a modelling error. Do not weaken a property to turn it green. Fix the code, and then the test passes.

| Test | What the user sees | Code |
|---|---|---|
| turn end > shows the run idle... | A failed prompt (`#failTurn`) writes the forced `tool.end`s and an `error`, but no `status` event. The reducer keeps `run.state` `running`, so `Transcript` keeps the working row and the composer keeps Stop until the next turn. Reasoning blocks keep `streaming`. Shortest log: `#1 user`, `#2 status running`, `#3 error`. Seen on the real server with the fake agent and the prompt `please fail`. | `applyEvent` in reducer.ts. `#failTurn` in sessions.ts. |
| thoughts with ids, across server restarts... | After a restart, `session/load` replays thought chunks with their original `messageId`. `#chunk` drops a known id only for messages, and `KnownHistory.messageIds` holds only `assistant` ids, so `reasoning.delta` is written again and `appendDelta` doubles the reasoning text. The claude-agent-acp replay sends thinking through the same path, with the message id. | `UpdateMapper.#chunk` in mapper.ts. `#load` in sessions.ts. |
| thoughts without ids, no restart | Thought chunks without a `messageId` all get `thought-${#anonymous}`, which does not change between turns. Turn 2's reasoning is appended to turn 1's reasoning block. | `UpdateMapper.#chunk` |
| messages without ids, across server restarts... | Replayed message chunks without a `messageId` are not recognised as known. They are written as `message-N` and shown a second time. | `UpdateMapper.#chunk` |
| messages with ids, interleaved... | Chunks `m1, m2, m1` close `m1` and open it again with only the new text. The second `assistant` event for `m1` replaces the first part. No agent is known to interleave message ids; this is a guess about reachability. | `UpdateMapper.#chunk` and `#closeMessage`, `applyEvent` case `assistant` |

When a fix lands, its test turns green. Remove its row and record the fix in docs/decisions.md.

## Read a counterexample

fast-check shrinks a failure and prints three things: the seed, the shrunk input (`Counterexample:`), and the assertion message. In the message, the server log is one line per event, such as `#7 reasoning.delta thought-0 "r1.0#0 "`. The stream test lists the commands it ran. Chunk text names its message: `m1.0#2` is message 0 of turn 1, chunk 2, and `r` is a thought. A garbled block therefore shows which messages were joined. Rerun the same case with `fc.assert(..., { seed, path })` from the printed values.

Real bug or modelling error:
- Read the log. If `serveEvents`, `SessionService` or the browser can write that same sequence, it is a real bug. Fold it through the real reducer with `scripts/fold-sse.ts` (below).
- It is a modelling error if the log contains something the production path cannot write. Examples: an event out of seq order in one stream, a `status` without a `user` before it, or a `tool_call_update` after the prompt response. Fix the generator in `server-log.ts` or the stream test's `framesFor`. Name the production rule the generator broke.
- A property is a promise to the user. Never relax one to match the code.

## Fold a real server transcript

`scripts/fold-sse.ts` folds an SSE transcript saved by `verify-mishu-server`'s `sse.sh` through the real reducer. It prints the run state, the streaming blocks, the running tools and the pending permissions:

```bash
node .claude/skills/verify-mishu-formal-web/scripts/fold-sse.ts <evidence>/sse-<name>.txt
```

The first finding was confirmed this way. Evidence: `<main checkout>/.work/verify-evidence/formal-web/20261111-032416/` (`sse-fail.txt`, `fold-fail.json`). Launch with `MISHU_VERIFY_EVIDENCE_ROOT="$(git rev-parse --path-format=absolute --git-common-dir)/../.work/verify-evidence/formal-web"` so new evidence lands next to it. Clean up with that skill's `cleanup.sh`.

## Bounds and what is not covered

- Transcript: 1 to 4 turns; per turn up to 2 messages, 2 thoughts and 2 tool calls; 1 to 3 chunks per message; 1 to 3 updates per tool. 400 runs per property.
- Stream: up to 30 commands, 2 sessions, 13 event kinds over 2-id pools, a server crash losing up to 3 events. 1000 runs.
- Out of scope:
  - permission requests in the agent script;
  - `plan`, `usage`, `title` and `commands` in the transcript generator (the stream test has them);
  - updates after the prompt response;
  - user-message count mismatches during replay;
  - the `problem` action;
  - EventSource giving up with a CLOSED error;
  - rendering in components.
- The transcript check runs the real mapper and reducer. It copies the glue in `SessionService.prompt`, `#finishTurn`, `#failTurn` and `#load` into `serverLog`, so a change there must be copied by hand. The same goes for `serveEvents` and `framesFor`.

## Coverage record

| Covered code | Run or modelled | Check |
|---|---|---|
| apps/web/src/conversation/reducer.ts: `conversationReducer`, `applyEvent`, `appendDelta`, `stopStreaming`, `updateTool` | run | transcript.prop.ts, stream.prop.tsx |
| apps/web/src/conversation/derive.ts: `isRunning`, `tools` | run | transcript.prop.ts (tool rows) |
| apps/web/src/conversation/reviews.ts: `withReviews` | run | transcript.prop.ts (review timeline) |
| apps/web/src/state/useConversation.ts: `useConversation` | run | stream.prop.tsx |
| apps/web/src/api/client.ts: `createHttpApi().openEvents` | run | stream.prop.tsx |
| packages/protocol/src/cursor.ts: `resolveCursor`, `formatCursor` | run | stream.prop.tsx |
| plugins/acp-runtime/src/mapper.ts: `UpdateMapper` (`map`, `endTurn`, `startReplay`, `endReplay`) | run | transcript.prop.ts |
| plugins/acp-runtime/src/sessions.ts: `prompt` (user + running), `#finishTurn`, `#failTurn`, `#load` (KnownHistory) | modelled in `serverLog` | transcript.prop.ts |
| plugins/acp-runtime/src/store.ts: `SessionStore.append` (seq from 1, listeners before the disk write) | modelled in `serverLog` and `restart` | both |
| apps/server/src/sse.ts: `serveEvents`, `startOf` | modelled in `framesFor` | stream.prop.tsx |

Sync commit: `a28074f` (main). The coverage above was confirmed against the code at that commit. When the covered code changes, reread the modelled rows against it, rerun, and only then move this commit forward.
