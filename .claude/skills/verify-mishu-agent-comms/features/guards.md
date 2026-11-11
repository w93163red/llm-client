# Guards

Three limits keep agent traffic bounded: a depth cap of 2, an allow-list of who may message whom, and a loopback-only MCP server that checks Host and Origin. Refusals come back as the tool result, so the calling agent can read them.

## Sub-features

- `guard-depth` refuses `handoff` and `assign` from a session at depth 2.
- `guard-allow` refuses a message to anyone who is not the caller or a child.
- `guard-origin` rejects a foreign Origin or Host with 403 and an unknown token with 404.

## How to get to it (user POV)

- Tool results read `refused: this session is at depth 2 and the cap is 2, ...` and `not allowed: session <id> may message only its caller and its own children (see list_agents)`.
- The MCP URL is `http://127.0.0.1:<port>/mcp/<token>`, passed to the agent in `mcpServers`. Only the agent sees the token.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `scripts/drive.sh depth`, `scripts/drive.sh allow`, `scripts/drive.sh origin`.
- **Depth.** A nested directive (root hands off to a child that hands off to a grandchild that hands off again). The root's text ends `tool handoff failed: refused: this session is at depth 2 and the cap is 2, so it cannot start another session`, and `GET /api/comms/teams` shows depths 0, 1 and 2 only.
- **Allow-list.** Two children of one root. One prompts `call send_message` to the other. Its text is `tool send_message failed: not allowed: ...` and `GET /api/comms/messages?session=<sibling>` is empty.
- **Origin.** `PORT=$($S/loopback-port.sh)`. `curl -X POST -H 'origin: https://evil.example' http://127.0.0.1:$PORT/mcp/x` gives 403. `-H 'host: evil.example'` gives 403. Without either, an unknown token gives 404.

## Gotchas

- `loopback-port.sh` finds the port from the server's own process tree. It cannot know a session's token, and does not need to: the Host and Origin checks run before the token lookup.
- The allow-list default is replaceable in code through `agentComms({ allow })`; the server wires the default.
