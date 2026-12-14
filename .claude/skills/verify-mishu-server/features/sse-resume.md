# SSE resume

A client that loses its connection comes back with the last cursor it saw and gets exactly the events it missed. A client holding a cursor from before a server restart is told to reset and gets the whole history again.

## Sub-features

- `sse-history` sends the history as plain `id` + `data` frames, then `event: synced`.
- `sse-resume` resumes after `Last-Event-ID` with no gap and no duplicate seq.
- `sse-header-wins` prefers `Last-Event-ID` over `?after`.
- `sse-reset-stale` sends `reset` (`stale-epoch`) and the full history after a restart.
- `sse-reset-range` sends `reset` for a malformed cursor (`malformed`) and a cursor past the last event (`out-of-range`).
- `sse-heartbeat` sends a `: heartbeat` comment about every 15 s.
- `sse-long-replay` sends a history of more than 2000 events (`COMPACT_ABOVE_EVENTS`) with the events a later event supersedes folded away (a run of tool updates of one tool, a run of deltas of one message, every `usage` and `commands` event but the last). Its seq numbers can skip, and each frame's id and `synced` stay exact, so a resume after any id gets the rest. A history of 2000 events or fewer is sent as it is, with no gap. `apps/server/test/sse-replay.test.ts` and `packages/protocol/test/compact.test.ts` prove it, and `apps/web/test/compact-parity.test.ts` proves the client shows the same transcript. The history is also written in chunks with backpressure and gzip when the browser sends `Accept-Encoding: gzip`.

## How to get to it (user POV)

- `GET /api/sessions/:id/events`, optionally with the `Last-Event-ID` header or `?after=<epoch>.<seq>`.

## Driving it with curl helpers

Preconditions:

- A session `$ID` with one finished `pong` turn (seven events, seq 1 to 7).

- **History.** Run `$S/sse.sh $ID resume-full 1`. The frames carry ids `<epoch>.1` to `<epoch>.7` and end with `event: synced` and `data: {"cursor":"<epoch>.7"}`. Headers file `sse-resume-full.headers.txt` shows `content-type: text/event-stream`, `cache-control: no-cache, no-transform` and `x-accel-buffering: no`. Keep `EPOCH` (the part before the dot).
- **Cut mid-turn.** Send `{"text":"slow"}` on a second session `$ID2`, run `$S/sse.sh $ID2 resume-part1 1` (the one second cut), and note `LAST` from its `last id:` line. Wait with `$S/wait-status.sh $ID2 idle 6`. Run `$S/sse.sh $ID2 resume-part2 1 $LAST`. The first frame of part 2 has the id of `LAST` plus one. Run `$S/sse.sh $ID2 resume-all 1` and compare: `cat <ids of part1> <ids of part2>` equals the ids of `resume-all`, using `grep '^id: ' file | cut -c5-`. There is no `event: reset` in part 2.
- **Header wins.** The helper cannot send both, so use curl: `curl -sN --max-time 1 -H "Last-Event-ID: $EPOCH.5" "$MISHU_VERIFY_URL/api/sessions/$ID/events?after=$EPOCH.0" > $MISHU_VERIFY_EVID/sse-header-wins.txt`. Only ids `.6` and `.7` appear, then `synced`.
- **Bad cursors.** `$S/sse.sh $ID reset-malformed 1 garbage` starts with `event: reset` and `data: {"reason":"malformed"}`, then all seven events. `$S/sse.sh $ID reset-range 1 $EPOCH.99` starts with `{"reason":"out-of-range"}`.
- **Restart.** Record `CURSOR=$EPOCH.4`. Run `$S/restart.sh`, which stops only our server and starts a new one on the same port and data dir. `$S/call.sh GET /api/sessions` lists `$ID` as `closed`. `$S/sse.sh $ID reset-stale 1 $CURSOR` starts with `event: reset` and `{"reason":"stale-epoch"}`, then ids `<newepoch>.1` to `.7`, then `synced`. The new epoch differs from `$EPOCH`.
- **Heartbeat.** `$S/sse.sh $ID heartbeat 17` contains at least one line `: heartbeat`.

## Gotchas

- A client with no cursor gets no `reset`, only history and `synced`.
- `synced` carries no `id`, so the client's `Last-Event-ID` stays on its last event.
- Seq numbers survive a restart because events are stored on disk; only the epoch changes.
- `sse.sh` cuts the stream after N seconds on purpose; curl exit code 28 is normal.
- The heartbeat check takes 17 s. Run it once per proof.
