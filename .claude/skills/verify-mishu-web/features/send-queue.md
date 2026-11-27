# Send while the agent works

A message typed and sent while the agent is still working is queued, not refused. It shows above the composer as pending with Edit and Remove, a second browser sees the same queue, it survives a reload, and the oldest queued message is sent when the turn ends. After Stop the queue is paused and waits for the user.

## Sub-features

- `queue-above` shows the sent text above the composer under the heading "Queued, sent in order after this turn (n)", empties the box, shows no failure, keeps the message out of the transcript, and offers Stop again for the empty box. While a turn runs the box placeholder reads "Queue a message for after this turn…" and the button title "Queue for after this turn (Enter)".
- `queue-edit` opens an editor with the text (Enter saves, Escape cancels) and shows the new text after Save.
- `queue-remove` takes a message out of the queue; it is never sent.
- `queue-device` shows the same queue, edits and removals in a second browser with its own profile.
- `queue-deliver` sends the oldest message when the turn ends and shows it as a user bubble in both browsers.
- `queue-reload` keeps the queue through a reload and sends it after the turn.
- `queue-stop` pauses the queue at Stop: the heading reads "Queue paused after Stop (n). Nothing is sent until you resume it." with a Resume queue button, Edit and Remove stay, nothing is sent 3.5 s later, and Resume queue sends the queue. A message typed while the queue is paused is sent at once and the older ones stay queued and paused; removing the last one clears the pause.
- `queue-reason` shows the server's reason in the composer when a send fails: `Not sent: <reason>. Your text is back in the box.`

## How to get to it (user POV)

- Send `slow` to a fake-agent session, then type another message and press Enter while it streams.

## Driving it with drive.ts

Preconditions: a real or built run (`real-send-queue` throws in a mock run). The scenario starts a second Chrome for the second device and removes it at the end.

- **Run.** `node scripts/drive.ts "$RUN" real-send-queue`.
- **Proof.** `real-send-queue/two-queued-light.png`, `two-queued-dark.png`, `paused-light.png`, `paused-dark.png`, `resumed.png`, `editing.png`, `delivered.png`, `after-reload.png`, `failure-reason.png`, and `second-device.png` (the second browser's view, saved in the run folder).

## Gotchas

- The failure case replaces `window.fetch` in the page with a 409 for `POST .../prompt`; the real reasons the server gives are checked by `verify-mishu-server`'s `queue.sh`.
- The fake agent edits when the prompt contains `edit` and asks for permission, so a queued text must not contain that word.
- The session list a client shows is polled every 2 s; the second browser needs up to that long to follow a change.
