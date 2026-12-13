---
name: verify-mishu-formal-web
description: Property-check the Mishu web client's transcript and event stream with fast-check on the real code. Covers the event translator and the items drawn from its messages, derive and reviews helpers, the useChatConversation hook with the HTTP client's openEvents, and the acp-runtime UpdateMapper that feeds them. Use after any change to apps/web/src/conversation, apps/web/src/chat, openEvents in apps/web/src/api/client.ts, plugins/acp-runtime/src/mapper.ts, the turn and load code in plugins/acp-runtime/src/sessions.ts, SessionStore.append, or apps/server/src/sse.ts.
---

# Formal check of the web transcript and event stream

The web client shows a session as a fold of server events. A bug here shows a user text twice, joins two answers into one block, loses an event after a reconnect, or leaves the "working" row up after the turn is over. Example tests reach only the orders someone wrote down. This check runs the real code on every generated event sequence, up to the bounds below.

## Run

```bash
bun run verify:formal:web
```

It takes about 8 s. It runs vitest with `apps/web/test/formal/vitest.config.ts` and fast-check 4.10.2 (pinned in `apps/web/package.json`). `bun run test` does not run these files (`*.prop.ts`, `*.prop.tsx`).

## The properties

`apps/web/test/formal/transcript.prop.ts`. The generator writes an ACP agent script: turns of message and thought chunks, tool calls and updates in any order, and an outcome of `end_turn`, `cancelled` or a failed prompt. A cancelled turn may be stopped part way: `Turn.stopAfter` says how many of its updates the agent got through before the Stop, and the rest it still streams after the Stop. `serverLog` copies the `#onUpdate` gate of `SessionService`: those late updates never reach the mapper, and the turn closes with `finishTurn('cancelled')` right after the last delivered one. The turn-end check expects the folded run to read `idle` with the outcome of that turn: `end_turn`, `cancelled`, or `failed` for a failed prompt, never `cancelled`. Some turns can have a server restart before them; the agent then replays the whole history through `session/load` with the original ids. `server-log.ts` runs the script through the real `UpdateMapper` (`map`, `finishTurn`, `failTurn`, `knownHistory`, `startReplay`, `endReplay`) and appends the drafts the way `SessionService` does. The real `conversationReducer` then folds the log.

1. **Transcript integrity**, once per agent shape (ids or no ids on messages and thoughts, messages interleaved or not, restarts or not). At every event, each assistant or reasoning block shows a prefix of one message the agent said. At the end, each message and thought is shown exactly once with its chunks joined in order, each prompt once, and each tool call once.
2. **Tool rows settle.** After every turn end, no tool row is `pending` or `in_progress` (`isRunning` in derive.ts).
3. **Turn end shows idle.** After every turn end, `run.state` is `idle` and no block is `streaming`.
4. **A stopped turn.** For every turn the agent kept streaming after the Stop, the view at the closing event is `idle` with `cancelled` and nothing is streaming, and nothing the agent said after the Stop (text, thought, tool call) is shown anywhere in the final view.
5b. **Agent work views** (`agent-work.prop.ts`). Drives the real `UpdateMapper` and event translator with plans, `todowrite` calls, subagent Task calls (foreground and background), their stamped steps and handbacks, across up to three turns ending in `end_turn`, `cancelled` or a failed prompt. `deriveAgentWork` lists each subagent once, a running one has no end time and a finished one has one, task indices are contiguous, after a cancelled last turn nothing is running or in progress, and after an `end_turn` no foreground subagent is running.
5. **Review timeline.** `withReviews` keeps every block in order and places every review entry exactly once.

`apps/web/test/formal/stream.prop.tsx` (jsdom). It drives the real `useChatConversation` hook with the real `createHttpApi().openEvents`, under React StrictMode on and off. `FakeEventSource` plays the browser: a reconnect sends `Last-Event-ID` (a new stream sends `?after=<cursor>` from its URL until its first event), nothing is dispatched after `close()`, and a frozen page dispatches nothing. `framesFor` plays `serveEvents`: it uses the real `resolveCursor`, sends `reset` for a stale epoch or an out-of-range cursor, and ends with `synced`. The commands are: append events to `s1` or `s2`, deliver some frames, drop the connection (optionally repeating the boundary event), restart the server (losing up to 3 events not yet flushed to disk), pagehide, persisted pageshow, and switch the session. A pagehide and a persisted pageshow stand for a tab coming back: the stream reopens after the last cursor and the state stays.

6. **Stream lifecycle.** Returning to the page (`show`) hands back the same view (compared as JSON), because only a server `reset` may clear it, and a stream that resumed after a cursor is never reset while the server keeps its epoch. After every command, at most one stream is open. It is for the shown session, and no stream is open while the page is hidden or no session is shown. The view equals the session's log applied once, in order, up to `lastSeq`. Before a reset arrives, the log can be one the server lost in a crash. At the end, the view is caught up, `synced`, and equal to the server's log, and unmount closes the stream.

## Read a counterexample

fast-check shrinks a failure and prints three things: the seed, the shrunk input (`Counterexample:`), and the assertion message. In the message, the server log is one line per event, such as `#7 reasoning.delta thought-1 "r1.0#0 "`. The stream test lists the commands it ran. Chunk text names its message: `m1.0#2` is message 0 of turn 1, chunk 2, and `r` is a thought. A garbled block therefore shows which messages were joined. Rerun the same case with `fc.assert(..., { seed, path })` from the printed values.

Real bug or modelling error:
- Read the log. If `serveEvents`, `SessionService` or the browser can write that same sequence, it is a real bug. Fold it through the real translator with `scripts/fold-sse.ts` (below).
- It is a modelling error if the log contains something the production path cannot write. Examples: an event out of seq order in one stream, a `status` without a `user` before it, or a `tool_call_update` after the prompt response. Fix the generator in `server-log.ts` or the stream test's `framesFor`. Name the production rule the generator broke.
- A property is a promise to the user. Never relax one to match the code.

## Fold a real server transcript

`scripts/fold-sse.ts` folds an SSE transcript saved by `verify-mishu-server`'s `sse.sh` through the real translator. It prints the run state, the streaming items, the running tools and the pending permissions:

```bash
node .claude/skills/verify-mishu-formal-web/scripts/fold-sse.ts <evidence>/sse-<name>.txt
```

It found and then confirmed the fix for a failed prompt (`please fail`, which left `run.state` running). Evidence: `<main checkout>/.work/verify-evidence/formal-web/20261111-032416/` (before) and `<main checkout>/.work/verify-evidence/fix-web-findings/` (before and after). Launch with `MISHU_VERIFY_EVIDENCE_ROOT="$(git rev-parse --path-format=absolute --git-common-dir)/../.work/verify-evidence/formal-web"` so new evidence lands next to it. Clean up with that skill's `cleanup.sh`.

## Bounds and what is not covered

- Transcript: 1 to 4 turns; per turn up to 2 messages, 2 thoughts and 2 tool calls; 1 to 3 chunks per message; 1 to 3 updates per tool. 400 runs per property.
- Stream: up to 30 commands, 2 sessions, 13 event kinds over 2-id pools, a server crash losing up to 3 events. 1000 runs.
- Out of scope:
  - permission requests in the agent script;
  - `plan`, `usage`, `title` and `commands` in the transcript generator (the stream test has them);
  - updates after the prompt response, except the ones a Stop drops (above), which the generator withholds by hand;
  - the agent's history on `session/load` after a Stop: the generator replays only the delivered updates. A real agent may have kept what it said after the cancel; the mapper then adds a message with a new id at the end of the replay, so text the user was never shown reappears after a restart (replaying the late updates in `serverLog` makes the integrity property fail for that reason; whether a real agent keeps them is not checked);
  - user-message count mismatches during replay;
  - the `problem` action;
  - EventSource giving up with a CLOSED error;
  - rendering in components.
- The transcript check runs the real mapper and translator. It copies the glue in `SessionService.prompt` (the `user` and `running` events) into `serverLog`, so a change there must be copied by hand. The turn end (`UpdateMapper.finishTurn` and `failTurn`, used by `#finishTurn` and `#failTurn`) and the replay history (`knownHistory`, used by `#load`) are the real code. The same copy rule goes for `serveEvents` and `framesFor`.
- A replayed message or thought without an id is matched to the stored one by position (`message-k`, `thought-k`). The check assumes the agent replays every one of them, in order, and that a user message separates replayed turns.

## Coverage record

| Covered code | Run or modelled | Check |
|---|---|---|
| apps/web/src/chat/translate.ts: `EventTranslator`, apps/web/src/conversation/items.ts: `itemsOfMessages` | run | transcript.prop.ts, stream.prop.tsx |
| apps/web/src/chat/translate.ts: the `checkpoint` and `branch` events (the snapshot flag of a user message, one branch item) | the carried turns, then one marker, then the new turns | transcript.prop.ts `a branched session` (carried turns shown once in order, exactly one branch block, the new turns once, a snapshot flag only on the user message its checkpoint names) |
| apps/web/src/chat/translate.ts: the `imported` event (one imported item after the replayed turns); plugins/acp-runtime/src/import.ts: `framedTurns` (each user message opens a turn, the next one or the end closes it) | the history of an imported session: every prompt and message once and in order, every turn closed, the marker last; a second replay against the stored events adds nothing | transcript.prop.ts `an imported session` |
| apps/web/src/conversation/derive.ts: `isRunning`, `tools` | run | transcript.prop.ts (tool rows) |
| apps/web/src/conversation/reviews.ts: `withReviews` | run | transcript.prop.ts (review timeline) |
| apps/web/src/conversation/agent-work.ts: `deriveAgentWork` (task list from a plan or `todowrite`; Claude Code, OpenCode and Codex subagents; the stopped, failed and late rules) | run | agent-work.prop.ts (the generated updates carry no Codex shape, no `toolResponse` facts and no OpenCode child session; those are covered by `agent-work.test.ts`) |
| apps/web/src/conversation/work.ts: `segmentItems`, `nestSubagents`, `leaves` | run | transcript.prop.ts (work grouping: every block once, in order; the generated logs carry no parent, so the nesting itself is covered by `work.test.ts`) |
| apps/web/src/chat/session-chat.ts and use-session-chat.ts: the session stream and `useChatConversation` | run | stream.prop.tsx |
| apps/web/src/api/client.ts: `createHttpApi().openEvents` | run | stream.prop.tsx |
| packages/protocol/src/cursor.ts: `resolveCursor`, `formatCursor` | run | stream.prop.tsx |
| plugins/acp-runtime/src/mapper.ts: `UpdateMapper` (`map`, `endTurn`, `finishTurn`, `failTurn`, `startReplay`, `endReplay`), `knownHistory`; the message lanes (one open message for the root and one for each parent tool call) and `parentToolCallId` | run | transcript.prop.ts (the generated updates carry no parent, so the lanes are covered by `mapper.test.ts`) |
| plugins/acp-runtime/src/sessions.ts: `prompt` (user + running) | modelled in `serverLog` | transcript.prop.ts |
| plugins/acp-runtime/src/sessions.ts: `#closeTurn` (the closing events of `cancel`), `#finishTurn`, `#failTurn`, `#load` | `#closeTurn` calls the run `finishTurn`; `#finishTurn` and `#failTurn` now do nothing for a stopped prompt (so a Stop writes its closing events once, at the Stop, and the agent's later answer writes none), and that is why the generator closes a stopped turn at the Stop; their own ordering is covered by sessions.test.ts | transcript.prop.ts |
| plugins/acp-runtime/src/sessions.ts: `#onUpdate` (the stopped-prompt gate, `SURVIVES_STOP`) | modelled in `serverLog` (`delivered`): the late updates are not mapped | transcript.prop.ts (stopped turn) |
| plugins/acp-runtime/src/mapper.ts: `subagentOf`, `settleMessages`, `replaying`; plugins/acp-runtime/src/sessions.ts: `#settleLateText` (a message that arrives after the turn closed gets its closing event once the text pauses) | not modelled: the generator withholds updates after the prompt response, and the settle is a timer | `mapper.test.ts` and `sessions.test.ts` ("text that arrives after the turn ended"), `subagents.sh` of `verify-mishu-server` |
| plugins/acp-runtime/src/store.ts: `SessionStore.append` (seq from 1, listeners before the disk write) | modelled in `serverLog` and `restart` | both |
| apps/server/src/sse.ts: `serveEvents`, `startOf` | modelled in `framesFor` | stream.prop.tsx |

Sync commit: `5fc20bb` (rewind-and-edit: `applyEvent` gained the `checkpoint` and `branch` cases, covered by the new property `a branched session`; `bun run verify:formal:web` passes (16 tests)). Earlier text: `9d4d5f9` (stop-button: `cancel` closes the turn at once, `#onUpdate` drops late updates, `#finishTurn` and `#failTurn` ignore a stopped prompt). The coverage above was confirmed by running `bun run verify:formal:web` (11 tests pass; removing the gate from `serverLog` turns the new property and the integrity properties red) and by reading the diff `e8a2606..9d4d5f9` of `sessions.ts` and `mapper.ts` (`mapper.ts` only gained `runsCommand` and the tool kind it reads; `map`, `finishTurn` and `failTurn` are unchanged). Earlier text: `18c99d2` (markdown-preview). The coverage above was confirmed by running `bun run verify:formal:web` (10 tests pass) and by reading the diff of the covered code: `apps/web/src/conversation/derive.ts` gained `markdownPathOf`, and `conversation/markdown.ts` now links `.md` code spans next to `.pdf` ones, pure helpers outside every covered function; `isRunning` and `tools` are unchanged. Earlier text: `8d6e3db` (paper-views, wire-pipeline and origin/main merged). The coverage above was confirmed by running `bun run verify:formal:web` (10 tests pass) and by reading the diff of the covered code: `apps/web/src/api/client.ts` gained one member, `upload`, next to `request`, and `openEvents` is unchanged; nothing else covered changed. Earlier text: `04864da` (plugin-ui, origin/main fcd92f2 merged, nothing new). The coverage above was confirmed by running `bun run verify:formal:web` (10 tests pass) and by reading the diff of the covered code: `apps/web/src/api/client.ts` gained one member, `request`, and `openEvents` is unchanged; nothing else covered changed. Earlier text: `e8d3e62` (math-fence, origin/main e8b249a merged, nothing new). The coverage above was confirmed against the code at that commit, by running `bun run verify:formal:web` (10 tests pass) and by reading the diff of the covered code since `eed9ec1`: only `apps/web/src/conversation/markdown.ts` changed (math drawing, `splitBlocks`, and now one argument to `maskMath`), none of it a covered function. Earlier text: confirmed at `eed9ec1` (skill-sources, merged with origin/main at eda155b), by reading the diff of the covered code since `4a1e8a2`. pdf-latex added `pdfPathOf` in derive.ts and `linkPdfPaths` in markdown.ts, pure helpers outside every covered function. Other branches added image attachments on user blocks, tool terminal output (`withTerminal`), `markFailedTurn`, a failed-turn error block that replaces an assistant block by `messageId`, a durable append in the store and `openEventStream` in sse.ts. None changes seq order, replay matching by position, the run state at a turn end or the review timeline. Not modelled: the error block that replaces an assistant block (the properties never generate such an error). When the covered code changes, reread the modelled rows against it, rerun, and only then move this commit forward.
