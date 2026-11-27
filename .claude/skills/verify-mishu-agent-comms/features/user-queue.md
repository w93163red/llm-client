# User queue and agent messages

A message the user sends to a session while it works is queued for that session and sent first when the turn ends. Messages that other agents sent to the same session wait behind it. Stop keeps the user's queue, and the hold on agent messages (decision SB5) lifts when the queued user message starts its turn.

## Sub-features

- `queue-order` sends the user's queued message before an agent message that was already waiting, then the agent message, as the next turn.
- `queue-stop` keeps the user's queued message through Stop: it runs right after the stopped turn, and the agent message that Stop held is delivered after it.
- `queue-removed` leaves the SB5 hold untouched when the user removed the queued message before Stop: the agent message stays `held` and the session stays idle.
- `queue-restart` proves the same order after a SIGKILL and a relaunch: the restarted server sends the user's message first, then delivers the agent message.

## How to get to it (user POV)

- Send a message to a running session whose Messages tab shows a waiting message from another session.

## Driving it with curl helpers

Preconditions: baseline. `queue-restart` kills the server and relaunches it.

- **Run it.** `scripts/queue.sh` runs the four flows, or one of `order`, `stop`, `removed`, `restart`. It prints `PASS` or `FAIL` per check and exits non-zero on a failure. `drive.sh all` does not include it.
- **Setup.** `prompt P slow`, `POST /api/comms/sessions/P/assign` for a child, `POST /api/comms/sessions/<child>/messages {"to":"P","message":"agent says hello"}` (state `queued`), then `POST /api/sessions/P/prompt {"text":"user first"}`, which answers 202 and lists the text in `unsent` of the session.
- **Order.** The `user` events of P read `slow`, `user first`, then the agent message (a prompt that ends with `agent says hello`), plus the child's result message.

## Gotchas

- A child started with assign also sends its result to P, so P receives more than one agent message; the script drops those prompts from the order it compares (`Result of ...`, `Task from ...`).
- The agent message is delivered only when the user's queue for that session is empty, so the order is by rule, not by timing.
