# Assign

An agent hands a task to another agent without waiting. The tool returns the child's session id at once, and when the child finishes, its final answer is delivered to the caller as a message that starts a new turn of the caller.

## Sub-features

- `assign-immediate` returns while the child is still running.
- `assign-result` delivers the child's final text as a `result` message once the caller is idle.

## How to get to it (user POV)

- An agent calls the MCP tool `assign` with `agent`, `prompt`, optional `cwd`.
- `GET /api/comms/messages?session=<id>` lists messages from or to a session.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `scripts/drive.sh assign`. By hand: prompt a root with `call assign {"agent":"fake","prompt":"slow"}` and wait for `idle`.
- **Immediate.** `GET /api/sessions` shows the root `idle` and its child `running`. The root's text is `tool assign returned: Assigned to session <child> (fake). Its final answer will arrive here as a message when it finishes.`
- **Result.** Poll `GET /api/comms/messages?session=$ROOT` until one message has `"kind":"result"` and `"state":"delivered"`. Its `text` is `part 1 part 2 ... part 10 ` (the slow fake reply). The root then shows a second `user` event starting `Result of a task you assigned, from agent session <child>`.

## Gotchas

- The result waits while the caller is running or waiting for the user, so it can arrive long after the child ended.
- Messages are kept in `<data dir>/comms/messages.jsonl` and survive a restart. A result lost because the server died while the child ran is sent once after the restart. See [Restart](./restart.md).
