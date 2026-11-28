# Send while the agent works

A message typed and sent while the agent is still working is never refused. When the agent takes input mid-turn (`SessionView.steerable`, announced by the agent in `initialize`) Enter sends it to the running agent at once: the user bubble shows in the transcript, the agent answers inside the same turn, and Option+Enter (Alt+Enter off a Mac) queues it instead. When the agent cannot, every send is queued. A queued message shows above the composer as pending with Edit and Remove, a second browser sees the same queue, it survives a reload, and the oldest queued message is sent when the turn ends. After Stop the queue is paused and waits for the user.

## Sub-features

- `send-now-copy` says which will happen while a steerable agent works: the hint `Sends now. Option+Enter queues it.` in the composer bar (it fits between the agent chip and the send button), the placeholder `Send a message to the running agent now…`, the button title `Send now (Enter). Option+Enter queues it for after this turn` and `data-delivery="now"` on the send button. An idle composer shows none of them.
- `send-now` shows the user bubble at once on Enter, keeps the queue block empty and the box empty, and shows the agent's `steered: <text>` reply (the fake agent's answer to `_session/steering`) as a message of its own below the bubble while the turn still runs (Stop is still offered); the log has one user event and one turn end, no new turn start. A second browser shows both.
- `send-now-queue-key` queues the message with Option+Enter under the old heading, keeps it out of the transcript, shows it in a second browser, and sends it as a turn of its own after the turn. Enter with a message already queued sends the new one at once and leaves the queued one behind it, still unsent 1.5 s later.
- `send-now-refused` shows an error row that quotes the text when the agent refuses the steer (`refuse-steer` in the message), keeps the message in the transcript and the turn running.
- `queue-copy` says it queues while a non-steerable agent works (the fake OpenCode): hint `Queues for after this turn.`, placeholder `Queue a message for after this turn…`, `data-delivery="queue"`; every sub-feature below runs on that session, with Enter and Option+Enter both queueing.
- `queue-above` shows the sent text above the composer under the heading "Queued, sent in order after this turn (n)", empties the box, shows no failure, keeps the message out of the transcript, and offers Stop again for the empty box. While a turn runs the box placeholder reads "Queue a message for after this turn…" and the button title "Queue for after this turn (Enter)".
- `queue-edit` opens an editor with the text (Enter saves, Escape cancels) and shows the new text after Save.
- `queue-remove` takes a message out of the queue; it is never sent.
- `queue-device` shows the same queue, edits and removals in a second browser with its own profile.
- `queue-deliver` sends the oldest message when the turn ends and shows it as a user bubble in both browsers.
- `queue-reload` keeps the queue through a reload and sends it after the turn.
- `queue-stop` pauses the queue at Stop: the heading reads "Queue paused after Stop (n). Nothing is sent until you resume it." with a Resume queue button, Edit and Remove stay, nothing is sent 3.5 s later, and Resume queue sends the queue. A message typed while the queue is paused is sent at once and the older ones stay queued and paused; removing the last one clears the pause.
- `queue-reason` shows the server's reason in the composer when a send fails: `Not sent: <reason>. Your text is back in the box.`

## How to get to it (user POV)

- Send `slow` to a fake-agent session, then type another message and press Enter while it streams: it goes to the agent now. Press Option+Enter instead to queue it.
- Start an OpenCode session (the fake one in a run launched with `MISHU_DEV_FAKE_MODES=1`), send `slow`, then type and press Enter: it is queued.

## Driving it with drive.ts

Preconditions: a real or built run launched with `MISHU_DEV_FAKE_MODES=1` (`real-send-queue` throws in a mock run, and throws in the non-steerable half when the registry has no fake OpenCode). The scenario starts a second Chrome for the second device and removes it at the end. The first half runs on the `fake` agent, the second on the fake `opencode`.

- **Run.** `MISHU_DEV_FAKE_MODES=1 MISHU_VERIFY_MODE=real scripts/launch.sh`, then `node scripts/drive.ts "$RUN" real-send-queue`.
- **Steerable half.** Start a `fake` session, send `slow`, read hint, placeholder, button title, `data-delivery` and that the hint's box lies between `composer-agent` and the send button without ellipsis, with `steer me` in the box, in both themes. Enter, then within 2 s the bubble, an empty queue block and box, the reply `steered: steer me` with Stop still shown, the same in a second browser, and in the event log one user event and, after it, one idle status with stopReason end_turn and no running status. Next `slow` and `queue me` with Alt+Enter (`Input.dispatchKeyEvent` with modifier 1): the block shows `queue me`, a second browser too; Enter with `now again` sends at once, the queued text stays; after the turn `queue me` is sent after `now again` and answered `echo: queue me`. Last `slow` and `refuse-steer please` with Enter: the error row quotes it.
- **Non-steerable half.** Start an `opencode` session (the fake without steering) and run the steps below: queue `second thing` with Enter and `third thing` with Alt+Enter, the second browser, Edit, Remove, delivery after the turn, reload, Stop and Resume queue, a message typed while paused, the failure reason.
- **Proof.** `real-send-queue/steerable-composer-light.png`, `steerable-composer-dark.png`, `steerable-composer-narrow.png`, `steered.png`, `queued-with-option-enter.png`, `steer-refused.png`, `non-steerable-composer-light.png`, `non-steerable-composer-dark.png`, `non-steerable-composer-narrow.png`, `two-queued-light.png`, `two-queued-dark.png`, `paused-light.png`, `paused-dark.png`, `resumed.png`, `editing.png`, `delivered.png`, `after-reload.png`, `failure-reason.png`, and `second-device.png` (the second browser's view, saved in the run folder).

## Gotchas

- Whether the send is steered or queued depends on the agent, not on the scenario: `fake` announces `_meta.steering.supported`, the fake `opencode` runs the same agent with `MISHU_FAKE_NO_STEERING=1`. A run without `MISHU_DEV_FAKE_MODES=1` cannot run the second half.
- The fake agent answers a steer with `steered: <text>` and a new message id for its next `slow` chunk, so the reply is a block of its own; its `slow` text is `part 1 part 2 ...`.
- At 1440 px the hint shows whole. The narrow shots are a 820 px window with the side panel closed: the hint stays on one line between the agent chip and the send button but is cut by an ellipsis (about 100 px wide, `Sends now. Op…`); the check asserts position and one line, not that the text is whole.
- Headless Chrome on a Mac reports a Mac platform, so the hint reads `Option+Enter`; the scenario accepts `Alt+Enter` too.
- The failure case replaces `window.fetch` in the page with a 409 for `POST .../prompt`; the real reasons the server gives are checked by `verify-mishu-server`'s `queue.sh`.
- The fake agent edits when the prompt contains `edit` and asks for permission, so a queued text must not contain that word.
- The session list a client shows is polled every 2 s; the second browser needs up to that long to follow a change.
