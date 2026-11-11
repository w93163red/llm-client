# Send message

An agent sends a message to another session. Mishu delivers it as a prompt on the receiver only when the receiver is idle, oldest first. Until then it is `queued`, or `blocked` while the receiver waits for the user.

## Sub-features

- `msg-queue` shows `queued` for a busy receiver.
- `msg-order` delivers in send order, one prompt per message.
- `msg-default-recipient` sends to the session that started the caller when `to` is omitted.
- `msg-yield-to-user` keeps a message `queued`, never `failed`, while its receiver is opening or while a user prompt waits for the turn. The user prompt takes the turn and the message follows it. No drive flow reaches this, since it needs a closed session and two callers in one event-loop window. The vitest cases `keeps a message queued while the receiver is opening for the user` and `lets the user prompt take the turn when the message called prompt first` in `plugins/agent-comms/test/comms.test.ts` run it on the real code.
- `msg-frame` prefixes the delivered text with the sender and a note that it is not from the user.

## How to get to it (user POV)

- An agent calls the MCP tool `send_message` with `message` and optional `to`.
- `GET /api/comms/messages` shows `state` `queued`, `blocked`, `delivered` or `failed`.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `scripts/drive.sh queue` and the last part of `scripts/drive.sh allow`.
- **Queue.** Root assigns a `slow` child. While the child runs, the root sends `first` and then `second` with `call send_message {"to":"<child>","message":"first"}`. `GET /api/comms/messages?session=<child>` shows both `queued`.
- **Order.** After the child finishes, both turn `delivered`, with `deliveredAt` of `first` before `second`. The child's user events end `slow`, `first`, `second`, each framed `Message from agent session <root> (fake), sent through Mishu.`
- **Default recipient.** A child prompts `call send_message {"message":"thanks"}`. The message goes to its parent.

## Gotchas

- Delivery is one message per receiver turn, so a long queue takes as many turns.
- A receiver that is closed or failed counts as idle and is reopened by the delivery. If a user prompt or a load is already opening it, the message waits for the next idle instead of failing.
