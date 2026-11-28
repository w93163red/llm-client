# User queue and agent messages

A message the user sends to a session while it works is queued for that session and sent first when the turn ends, or, when the receiver takes input mid-turn and the request does not say `deliver: "queue"`, steered into the running turn at once (then no user queue exists and the agent messages wait only for the turn to end). Messages that other agents sent to the same session wait behind it. Stop keeps the user's queue but pauses it: nothing starts until the user resumes it, and the agent messages stay held behind it (decision SB5). After Resume the user's message runs first, which lifts the hold, and the agent messages follow.

## Sub-features

- `queue-steer` sends a user message with the default delivery to a running receiver that announces steering: 202 `{ok, steered: true}`, no `unsent`, no pause, the message already in the transcript while the receiver runs, the agent message still `queued` until the turn ends and then delivered after the user message.
- `queue-nosteer` does the same to `opencode` (the fake without steering, `MISHU_DEV_FAKE_MODES=1` at launch): the user message queues by default and runs before the agent message.
- `queue-order` (with `deliver: "queue"`) sends the user's queued message before an agent message that was already waiting, then the agent message, as the next turn.
- `queue-stop` pauses the user's queued message at Stop: for 3 s nothing starts and the agent message stays `held`; after `POST /api/sessions/:id/resume-queue` the user message runs first and the held agent message follows.
- `queue-typed` lets a message typed after Stop run at once; while the older user queue is still paused the agent message is not delivered and the older message is not sent; after Resume the older message runs, then the agent message.
- `queue-removed` leaves the SB5 hold untouched when the user removed the queued message before Stop: the agent message stays `held` and the session stays idle.
- `queue-restart` proves the same order after a SIGKILL and a relaunch: the restarted server sends the user's message first, then delivers the agent message.

## How to get to it (user POV)

- Send a message to a running session whose Messages tab shows a waiting message from another session.

## Driving it with curl helpers

Preconditions: baseline. `queue-restart` kills the server and relaunches it.

- **Run it.** `scripts/queue.sh` runs the seven flows, or one of `order`, `steer`, `nosteer`, `stop`, `typed`, `removed`, `restart`; the SQ7 flows send the user message with `"deliver":"queue"`. It prints `PASS` or `FAIL` per check and exits non-zero on a failure. `drive.sh all` does not include it.
- **Setup.** `prompt P slow`, `POST /api/comms/sessions/P/assign` for a child, `POST /api/comms/sessions/<child>/messages {"to":"P","message":"agent says hello"}` (state `queued`), then `POST /api/sessions/P/prompt {"text":"user first","deliver":"queue"}`, which answers 202 and lists the text in `unsent` of the session.
- **Order.** The `user` events of P read `slow`, `user first`, then the agent message (a prompt that ends with `agent says hello`), plus the child's result message.

## Gotchas

- A child started with assign also sends its result to P, so P receives more than one agent message; the script drops those prompts from the order it compares (`Result of ...`, `Task from ...`).
- The agent message is delivered only when the user's queue for that session is empty, so the order is by rule, not by timing.
