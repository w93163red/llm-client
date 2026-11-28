# Stop

A user presses Stop in the middle of a reply or a tool call. The turn ends at once and completely: the session reads idle as soon as Stop returns, the log's last event is the closing status with `stopReason` `cancelled`, nothing the agent keeps sending after that reaches the log, and a tool the turn started no longer runs.

## Sub-features

- `stop-idle` shows the session `idle` in `GET /api/sessions` right after `POST /api/sessions/:id/cancel` returns, with no wait.
- `stop-closed` ends the log with `status` `idle` `stopReason` `cancelled`, and no `assistant.delta`, `assistant`, `reasoning.delta`, `tool.start`, `tool.update`, `tool.end`, `plan` or `usage` event has a higher seq than it, even 3.5 s later while the agent still streams. Every event up to that status has a `ts` no later than the moment Stop returned, so Stop is not waiting for the agent to finish.
- `stop-next-prompt` accepts a `pong` sent after Stop, also one sent at once while the agent still streams; the answer is plain `{ok: true}`, since an idle session has no turn to steer and no queue to join. It ends `end_turn` and its turn holds only `pong`, never the `late text` or `late thought` strings.
- `stop-tool` kills the process of a running shell tool within 3 s and ends its tool row with `ok` false.
- `stop-steered` presses Stop after a message was steered into the turn (`ignore-stop 4000` then a message sent now): the steered reply is in the log, Stop returns with the session idle, no queue exists, the closing status is last 3.5 s later and a `pong` after it shows only `pong`.
- `stop-paused` presses Stop with one message sent with `deliver: "queue"` and one steered: the steered one stays in the transcript, the queue is paused with only the queued message, nothing starts for 3.5 s, and `resume-queue` sends the queued one.
- `stop-twice` answers a second Stop on the idle session with 200 and adds no event.

## How to get to it (user POV)

- The Stop button in the composer while a turn runs, which calls `POST /api/sessions/:id/cancel`.

## Driving it with curl helpers

Preconditions:

- A launched run (`$S/launch.sh`, `$S/doctor.sh` all `ok`).

`$S/stop.sh` runs every check below and prints `PASS` or `FAIL` per check; it writes `stop-summary.txt`, `events-*.jsonl` and the `sse-*.txt` transcripts into the evidence dir, and exits 1 on any `FAIL`. To drive one case by hand:

- **Stop in a stream.** In a fresh session send `{"text":"ignore-stop 2500"}`. The fake agent keeps sending a tool call, thought chunks and message chunks for 2.5 s and ignores Stop until then. After about 1 s of `$S/sse.sh $ID stream-live 1` frames, run `$S/call.sh POST /api/sessions/$ID/cancel`, then at once `curl -s $MISHU_VERIFY_URL/api/sessions | jq -r '.sessions[] | select(.id=="'$ID'") | .status'`, which prints `idle`. After 3.5 s run `$S/sse.sh $ID stream 1`. The last `data:` frame is the `status` frame with `"state":"idle","stopReason":"cancelled"`, and no frame after the cancel carries a `late text` string.
- **Stop in a tool call.** Send `{"text":"run-shell sleep 3<5 random digits>"}` with a number no other process uses. `pgrep -f "sleep 3NNNNN"` finds the process while the tool runs and nothing within 3 s of Stop. The `tool.end` frame of that tool has `"ok":false`.
- **Prompt after Stop.** Send `{"text":"pong"}` right after Stop. The status goes `idle`, the new turn is `user`, `assistant.delta`, `assistant`, `usage` and `status` with `"stopReason":"end_turn"`, and the assistant text is `pong`.
- **Second Stop.** `EXPECT=200 $S/call.sh POST /api/sessions/$ID/cancel` on the idle session, then the event count from `$S/sse.sh` is unchanged.

## Gotchas

- `ignore-stop <ms>` is a fake-agent directive: the agent answers `session/prompt` only after `<ms>`, so a prompt sent at once after Stop waits for it (the server allows up to 10 s) and a `pong` only ends after the agent finishes.
- `run-shell <command>` runs the command through `/bin/sh` and kills it when the turn is cancelled. Use a number in `sleep` that no other process uses, so `pgrep -f` matches only this run. The script kills a leftover process with that number when it ends.
- Two checks guard the closing status. Seq order: a late event has a higher seq than the closing status. Time: a log that keeps filling until the agent answers (the old behaviour) has the closing status last too, but its late events carry a `ts` after the moment Stop returned. Both must hold.
- The 3.5 s wait must stay longer than the 2.5 s the agent streams, or a late event could still be on its way.
