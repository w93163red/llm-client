# Stop

Pressing Stop in the composer ends the turn at once and completely. The composer shows Send again, the transcript stops changing, a tool the turn started is shown failed and what it ran is gone, and a message sent right after Stop is answered without anything the stopped turn still wanted to say. A message sent to the running agent (send now) is part of the turn, so Stop ends it like any other. A message queued with Option+Enter pauses at Stop. A message another agent had queued for the stopped session is held until the user's next message to it.

## Sub-features

- `send-back` shows Send, no working row and no open tool row within 500 ms of the click, with the turn closed in the event log as status idle with stopReason cancelled.
- `quiet` keeps the transcript text, the reasoning events and the event log unchanged for 4 s after the click while the fake agent keeps streaming.
- `tool-stopped` shows the tool row of a running shell as failed at once and kills the shell on the machine.
- `next-message` answers `pong` sent right after a Stop with exactly `pong`.
- `reload` replays the same transcript after a reload, with no late text.
- `held` shows a `held` row in the Messages tab for a message waiting for a stopped session, sent after the next message to it.
- `stop-after-steer` ends a turn that already took a message sent to the running agent: Send within 500 ms, the last event of the log idle with stopReason cancelled, no queue block, no new running status, the transcript and the log unchanged until 3.5 s.
- `stop-queued` pauses a message queued with Option+Enter at Stop (heading `Queue paused after Stop (1). Nothing is sent until you resume it.`, Resume queue), sends nothing for 3.5 s, and Resume queue sends it.
- `typed-after-stop` sends a message typed after Stop at once while an older queued message stays queued and paused, also while the turn it started runs: a message sent then goes to the running agent and the paused queue is unchanged, still paused after the turn, and removing its last message clears the pause.
- `held-behind-steer` leaves an agent message waiting for a busy receiver `queued` (not held, not delivered) when the user sends the receiver a message to the running agent, delivers it after the turn with the user's message first in the transcript, or holds it at Stop like before (SQ7 and SN7 in `docs/decisions.md`).

## How to get to it (user POV)

- Send `ignore-stop 3000` to a fake-agent session. The agent streams thought, text and a tool call for 3 s even after it is stopped. Press Stop.
- Send `run-shell sleep 3<digits>`, then press Stop while the tool row spins.
- Ask an agent to assign work to a second session and send it a message while it is busy, then open the second session, press Stop and open its Messages tab.
- Send `slow` to a fake-agent session, send another message while it streams (the agent answers `steered: <text>` inside the turn), then press Stop.
- Send `slow`, press Option+Enter on a second message, press Stop: the queue block says it is paused.

## Driving it with drive.ts

Preconditions: a real or built run. Both scenarios throw in a mock run.

- **Run.** `node scripts/drive.ts "$RUN" real-stop real-stop-held`.
- **a.** Prompt `ignore-stop 3000`, wait for `late text 3`, click `[data-testid="stop-button"]`. Within 500 ms `send-button` exists and `stop-button`, `working-row` and any `tool-row` with `data-status` in_progress or pending do not. The transcript text and the count of reasoning events are recorded at 500 ms and compared at 4 s, as is the event log read from `GET /api/sessions/<id>/events`; the last event is `status` idle with stopReason cancelled, the tool row is `failed`.
- **d.** `Page.reload`, then the transcript text equals the one taken at 4 s.
- **b.** Prompt `run-shell sleep 3<5 random digits>`. `pgrep -f` finds the shell before Stop. After Stop within 500 ms Send is back, the shell row is `failed`, and within 3 s `pgrep` finds nothing.
- **c.** In a new session send `ignore-stop 3000`, Stop, and send `pong` at once. The assistant texts after the last user bubble are exactly `pong`, nothing after that bubble contains `late text` or `late thought`, and a reload keeps the last answer `pong`.
- **held.** `real-stop-held` assigns `slow` to a child, sends it a message with `send_message`, opens the child, presses Stop and reads Messages: the row is `held` with `Held because you stopped Assignment: slow; sent after your next message to it`, still `held` 3 s later, and turns `delivered` after `pong` is sent to the child. Screenshots in light and dark.
- **e.** New session whose first message is `slow`; wait for `part 1`, send `steer then stop` with the Send button, wait for the bubble and `steered: steer then stop` with Stop still shown, click Stop. Within 500 ms the idle composer; the last event of the log is `status` idle with stopReason cancelled; the transcript text and the log length are the same at 0.5 s and 3.5 s; no queue block; the count of `running` status events is the same as before Stop.
- **f.** `slow`, then `queued for stop` with Option+Enter (modifier 1), Stop: the queue block has `data-paused="true"`, the heading above, Resume queue; 3.5 s later no bubble with the text; click Resume queue: the bubble and `echo: queued for stop`.
- **g.** `slow`, `older queued` with Option+Enter, Stop, then `slow` with Send: a second user bubble, Stop shown, the older message still queued and paused. Send `steer past the paused queue`: bubble and `steered: ...` at once, the block still holds only `older queued` and stays paused; after the turn it is still unsent; Remove clears the block.
- **held-behind-steer.** `real-stop-held` assigns a second and a third child `slow` and sends each an agent message with `send_message`. In each child it sends `user steer <finish|stop>` with Enter: the bubble and `steered: ...` appear at once, there is no user queue block, and the agent row stays `queued` (also 1.5 s later, with no `Message from agent session` bubble). In the first child the row turns `delivered` after the turn and the user's bubble comes before the agent's; in the second child Stop turns it `held`, it stays `held` for 3 s, and `pong` delivers it.
- **Proof.** `real-stop/a-before-stop.png`, `a-at-500ms.png`, `a-at-4s.png`, `d-after-reload.png`, `b-before-stop.png`, `b-after-stop.png`, `c-pong.png`, `e-before-stop.png`, `e-after-stop.png`, `f-paused.png`, `g-steered-past-paused-queue.png`, `real-stop-held/before-stop.png`, `held-light.png`, `held-dark.png`, `delivered-after-next-message.png`, `steer-finish-waiting.png`, `steer-stop-waiting.png`, `steer-stop-held.png`.

## Gotchas

- The fake agent's `ignore-stop <ms>` directive keeps emitting after the cancel, as a real agent may, so a pass means the server drops those updates. A stop that only hides them in the UI fails the event log check.
- The transcript shows no `Stopped` label: a stopped turn is the idle composer plus the closing status event, which the scenario reads from the log.
- A user Stop on a child also sends the child's `was cancelled before it answered` result to its parent, so the child's Messages tab can hold a delivered row next to the held one.
- The Messages tab chip follows the 2 s session poll, so the scenario waits for the chip instead of reading it at once.
- The held scenario needs `MISHU_FAKE_AGENT_SLOW_CHUNK_MS` as `launch.sh` sets it, so that `slow` lasts about 12 s.
