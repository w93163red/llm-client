# Stop

Pressing Stop in the composer ends the turn at once and completely. The composer shows Send again, the transcript stops changing, a tool the turn started is shown failed and what it ran is gone, and a message sent right after Stop is answered without anything the stopped turn still wanted to say. A message another agent had queued for the stopped session is held until the user's next message to it.

## Sub-features

- `send-back` shows Send, no working row and no open tool row within 500 ms of the click, with the turn closed in the event log as status idle with stopReason cancelled.
- `quiet` keeps the transcript text, the reasoning events and the event log unchanged for 4 s after the click while the fake agent keeps streaming.
- `tool-stopped` shows the tool row of a running shell as failed at once and kills the shell on the machine.
- `next-message` answers `pong` sent right after a Stop with exactly `pong`.
- `reload` replays the same transcript after a reload, with no late text.
- `held` shows a `held` row in the Messages tab for a message waiting for a stopped session, sent after the next message to it.

## How to get to it (user POV)

- Send `ignore-stop 3000` to a fake-agent session. The agent streams thought, text and a tool call for 3 s even after it is stopped. Press Stop.
- Send `run-shell sleep 3<digits>`, then press Stop while the tool row spins.
- Ask an agent to assign work to a second session and send it a message while it is busy, then open the second session, press Stop and open its Messages tab.

## Driving it with drive.ts

Preconditions: a real or built run. Both scenarios throw in a mock run.

- **Run.** `node scripts/drive.ts "$RUN" real-stop real-stop-held`.
- **a.** Prompt `ignore-stop 3000`, wait for `late text 3`, click `[data-testid="stop-button"]`. Within 500 ms `send-button` exists and `stop-button`, `working-row` and any `tool-row` with `data-status` in_progress or pending do not. The transcript text and the count of reasoning events are recorded at 500 ms and compared at 4 s, as is the event log read from `GET /api/sessions/<id>/events`; the last event is `status` idle with stopReason cancelled, the tool row is `failed`.
- **d.** `Page.reload`, then the transcript text equals the one taken at 4 s.
- **b.** Prompt `run-shell sleep 3<5 random digits>`. `pgrep -f` finds the shell before Stop. After Stop within 500 ms Send is back, the shell row is `failed`, and within 3 s `pgrep` finds nothing.
- **c.** In a new session send `ignore-stop 3000`, Stop, and send `pong` at once. The assistant texts after the last user bubble are exactly `pong`, nothing after that bubble contains `late text` or `late thought`, and a reload keeps the last answer `pong`.
- **held.** `real-stop-held` assigns `slow` to a child, sends it a message with `send_message`, opens the child, presses Stop and reads Messages: the row is `held` with `Held because you stopped Assignment: slow; sent after your next message to it`, still `held` 3 s later, and turns `delivered` after `pong` is sent to the child. Screenshots in light and dark.
- **Proof.** `real-stop/a-before-stop.png`, `a-at-500ms.png`, `a-at-4s.png`, `d-after-reload.png`, `b-before-stop.png`, `b-after-stop.png`, `c-pong.png`, `real-stop-held/before-stop.png`, `held-light.png`, `held-dark.png`, `delivered-after-next-message.png`.

## Gotchas

- The fake agent's `ignore-stop <ms>` directive keeps emitting after the cancel, as a real agent may, so a pass means the server drops those updates. A stop that only hides them in the UI fails the event log check.
- The transcript shows no `Stopped` label: a stopped turn is the idle composer plus the closing status event, which the scenario reads from the log.
- A user Stop on a child also sends the child's `was cancelled before it answered` result to its parent, so the child's Messages tab can hold a delivered row next to the held one.
- The Messages tab chip follows the 2 s session poll, so the scenario waits for the chip instead of reading it at once.
- The held scenario needs `MISHU_FAKE_AGENT_SLOW_CHUNK_MS` as `launch.sh` sets it, so that `slow` lasts about 12 s.
