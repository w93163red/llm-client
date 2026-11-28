# Send while the agent works

A user sends a message while the agent is still working. The message is not refused. When the agent takes input mid-turn (it announces `_meta.steering.supported` and `GET /api/sessions` shows `steerable: true`), the server sends the message to the running turn at once (send now). Otherwise, or when the request carries `deliver: "queue"`, the server queues it for that session, every client sees it as pending, and the oldest queued message starts the next turn as soon as the current one ends.

## Sub-features

- `send-now` answers `POST /api/sessions/:id/prompt` while a turn runs on a steerable agent with 202 `{ok: true, steered: true}` (no `queued`). `unsent` stays empty. The event log has the `user` event, a `checkpoint` event for it and the agent's reply (`steered: <text>` from the fake) at once, while the status is still `running`, and the turn ends once. A steered message beside a waiting queue does not touch the queue.
- `send-refused` answers 202 for text the agent refuses (`refuse-steer` in the fake), then writes an `error` event (source `app`) that quotes the message; the turn goes on.
- `send-queue` queues with `deliver: "queue"` even for a steerable agent, and queues by default for an agent without steering (`opencode` with `MISHU_DEV_FAKE_MODES=1`, or `MISHU_FAKE_NO_STEERING=1`).
- `queue-accept` answers `POST /api/sessions/:id/prompt` with 202 and the queued message (`{ok: true, queued: {id, text, ...}}`) while a turn runs. The message is in `unsent` of `GET /api/sessions` and not in the transcript. On an idle session the answer is `{ok: true}` and a turn starts.
- `queue-deliver` sends the oldest queued message when the turn ends, one turn per message, in the order they were queued. The queue is empty afterwards.
- `queue-change` changes a queued message with `POST /api/sessions/:id/queue/:messageId` (`{text}`) and removes one with `DELETE` on the same path. A message that was already sent or removed answers 404 with `that message is no longer queued: it was already sent or removed`; a blank replacement answers 400.
- `queue-stop` keeps the queue through Stop but pauses it: the session reads `idle` at once, `GET /api/sessions` shows `queuePaused: true` and the messages in `unsent`, and nothing is sent, also 3.5 s later. `POST /api/sessions/:id/resume-queue` clears the pause and sends the queue in order (404 `no message is waiting in the queue` on an empty queue). A message typed while the queue is paused is sent at once, before the paused ones, and the queue stays paused. Removing the last queued message clears the pause.
- `queue-durable` writes the queue into the session file (`unsent`, and `queuePaused` when paused), so a restarted server still has it, sends an unpaused queue after the restart, and leaves a paused one paused.
- `queue-reason` answers a send that fails with the server's reason in `error.message`.

## How to get to it (user POV)

- Type in the composer while the agent works and press Enter. The message shows above the composer as queued, with Edit and Remove.

## Driving it with curl helpers

Preconditions:

- A launched run with `MISHU_DEV_FAKE_MODES=1` (`$S/launch.sh`, `$S/doctor.sh` all `ok`).

`$S/queue.sh` runs every check below and prints `PASS` or `FAIL` per check; it writes `queue-summary.txt`, `events-*.jsonl` and `sse-*.txt` into the evidence dir and exits 1 on any `FAIL`. By hand:

- **Send now.** In a fresh `fake` session send `{"text":"slow"}`, wait for `running`, then send `{"text":"hello"}`: the answer is `{"ok":true,"steered":true}` and `jq -c . $MISHU_VERIFY_DATA/sessions/$ID.events.jsonl` shows the `user`, `checkpoint` and `steered: hello` events before the closing `status`.
- **Queue.** In a fresh session send `{"text":"slow"}` (the agent streams for about 2 s), wait for `running`, then send `{"text":"pong","deliver":"queue"}`. The answer is 202 with `queued`; `curl -s $MISHU_VERIFY_URL/api/sessions | jq '.sessions[] | select(.id=="'$ID'") | .unsent'` lists it. After the turn `$S/sse.sh $ID after 1` shows a second `user` event with `pong`.
- **Change and remove.** `$S/call.sh POST /api/sessions/$ID/queue/$MESSAGE '{"text":"new text"}'`, `$S/call.sh DELETE /api/sessions/$ID/queue/$MESSAGE`.
- **Stop.** Queue a message, then `$S/call.sh POST /api/sessions/$ID/cancel`. The session is idle, the queue is paused and nothing is sent. `$S/call.sh POST /api/sessions/$ID/resume-queue` sends it.
- **Restart.** Queue two messages, read `jq .unsent $MISHU_VERIFY_DATA/sessions/$ID.json`, run `$S/restart.sh`; both are sent after the restart. With a Stop before the restart the queue stays paused until `resume-queue`.

## Gotchas

- The fake agent edits when the prompt contains `edit` and asks for permission; do not use that word in a queued text.
- A queued message whose turn cannot start (an attachment that is gone, an agent that is not installed) is dropped with an `error` event in the transcript that carries its text.
- The queue is read from the session list, which a client polls every 2 s; a second tab sees a change within that time.
