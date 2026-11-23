# Disable and enable

The user can turn agent comms off and on again in the plugin manager while the server keeps running. The new plugin instance reads `<data dir>/comms/messages.jsonl` the way a restart does. A message that waited through the disable is delivered once after the enable, and an assign child that kept running sends its real final answer once.

## Sub-features

- `reapply-queued` holds a message while comms is off, even after its receiver went idle, delivers it once after the enable, and a second disable and enable changes nothing.
- `reapply-assign` keeps an assign child running across the disable and enable, and the caller then gets one `result` message whose text is the child's final answer, not the restart text.

## How to get to it (user POV)

- The plugin manager, or `POST /api/plugins/agent-comms/disable` and `POST /api/plugins/agent-comms/enable` from loopback, each with the body `{"cascade":true}`, because the paper pipeline depends on agent comms: the cascade stops it with agent comms and starts it again with it. Each answers the plugin status: `disabled`, then `active`.
- `GET /api/plugins` lists `agent-comms` with its `state`.
- `GET /api/comms/messages?session=<id>` and the receiver's SSE transcript show the result, as in the restart flows.

## Driving it with curl helpers

Preconditions: baseline. The flows do not kill the server, so they can run in any order; `drive.sh all` runs them before the restart flows.

- **Run it.** `scripts/drive.sh reapply`, or one of `reapply-queued`, `reapply-assign`.
- **Queued.** A child prompts `call send_message {"message":"..."}` while its root runs `slow`. Disable. The root finishes its turn and its transcript does not hold the message. Enable: the message turns `delivered`. Disable and enable again: still one `user` event with that `commsId`, and one assistant reply after it.
- **Assign.** A root prompts `call assign {"agent":"fake","prompt":"slow"}`. Disable and enable while the child runs. The child stays `running`. When it ends, one `result` message arrives whose text equals the child's last assistant text, and the child's team node has `endedAt`.

## Gotchas

- While comms is disabled, `/api/comms/*` has no service behind it. The flows read messages only after the enable.
- A disable waits for a delivery or a delegation that is in flight, up to the plugin host's apply timeout (5 s). Past that the new instance may open next to the old one; the `in-transcript` answer of `promptIfIdle` keeps that from prompting a message twice.
- The fake agent fails any prompt whose text contains `fail` and exits on `crash`. Keep those words out of message texts.
