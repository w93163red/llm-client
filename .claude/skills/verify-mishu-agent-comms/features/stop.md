# Stop

Pressing Stop on a session ends its turn at once and completely: the children it started in that turn stop with it, nothing they answer wakes it up again, and the messages that were waiting for it are held until the user prompts it again.

## Sub-features

- `stop-children` stops a child that the stopped turn started (a user-started assign made while the parent runs). The child is idle within 1 s with the closing status `idle` and stop reason `cancelled`. For 3 s after, the parent gets no `result` message, no delivery and no second user event.
- `stop-earlier-child` leaves a child that an earlier turn started. It keeps running and finishes by itself with `end_turn`.
- `stop-held` holds a message that waited for the running parent (state `held`). The parent stays idle with one user event. The user's next prompt (`pong`) delivers the message as a prompt.
- `stop-held-restart` is the same across a SIGKILL and a relaunch on the same data dir: the message is still `held`, the parent gets no turn by itself, and `pong` delivers it.
- `stop-steered` steers a user message into the running parent (default delivery, answer `steered: true`) while an agent message waits, then presses Stop: the agent message is `held`, no user queue exists or is paused, for 3 s the parent stays idle with two user events, and the user's next prompt (`pong`) delivers the held message after the steered one.
- `stop-depth` stops a chain parent, child, grandchild (depths 0, 1, 2) that was started in the stopped turn. The grandchild is stopped too.

## How to get to it (user POV)

- The Stop button in the composer (`POST /api/sessions/:id/cancel`).
- The Messages tab shows `Held because you stopped X; sent after your next message to it`.

## Driving it with curl helpers

Preconditions: baseline. `held-restart` kills the server and relaunches it, so run it after the flows you want to keep a server for.

- **Run it.** `scripts/stop.sh` runs the six flows, or one of `children`, `earlier-child`, `held`, `held-restart`, `steered`, `depth`. It prints `PASS` or `FAIL` per check and exits non-zero on a failure. `drive.sh all` does not include it.
- **Child of the stopped turn.** `prompt P slow`, then `POST /api/comms/sessions/P/assign {"agent":"fake","prompt":"slow"}` while P runs (the child's `createdAt` is after P's turn began), then `POST /api/sessions/P/cancel`. `GET /api/comms/messages?session=P` has no `result` and nothing `delivered`.
- **Held message.** While P runs, `POST /api/comms/sessions/<child>/messages {"to":"P","message":"..."}` gives `queued`. After the cancel it reads `held`.
- **Depth.** The child's prompt is `call handoff {"agent":"fake","prompt":"slow"}`, so the child is still running while the grandchild is. P runs `ignore-stop 8000` so the chain has time to start.

## Gotchas

- Which children stop is decided by time: a child whose `createdAt` is before the parent's turn began is left alone. The scripts make the order explicit by starting that child while the parent is idle.
- The fake agent keeps streaming after a cancel for the prompt `ignore-stop <ms>`. The runtime drops those updates; the checks read the closing status and the transcript of the stopped session.
- Each transcript read in a poll costs about 1 s, so a 3 s hold window polls only a few times.
