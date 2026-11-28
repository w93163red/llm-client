# Mishu agent-comms verification map

This directory is the maintained source for verifying agent-to-agent communication. Read this index, then the feature file that matches the change.

## Baseline preconditions

- A run started with `scripts/launch.sh` and checked with `scripts/doctor.sh`, all lines `ok`.
- Each recipe creates its own sessions. Never reuse a session from another feature.
- Never drive an instance that this verification run did not start.

## Driving conventions

- `S=.claude/skills/verify-mishu-agent-comms/scripts`, and `. .scratch/verify-agent-comms/current.env` gives `$MISHU_VERIFY_URL` and `$MISHU_VERIFY_EVID`.
- Sessions use agent `fake` and cwd `/tmp`.
- A prompt line `call <tool> <json>` makes the fake agent call that tool on its injected MCP server and say `tool <name> returned: <text>` or `tool <name> failed: <text>`. Nest by escaping: build the inner directive, then pass it as a JSON string with `jq -nc --arg p "$inner" '{agent:"fake",prompt:$p}'`.
- Fake prompt keywords still work: `pong` answers pong, `slow` streams for about 2 s, `edit` asks for permission.
- Use `wait-status.sh` and polling of `/api/comms/messages` instead of fixed sleeps.

## Feature entry contract

Each feature file starts with an H1 and one paragraph on the user-visible behavior, then exactly four H2 sections in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with curl helpers`, `Gotchas`.

## Features

- [Handoff](./handoff.md) covers the blocking tool, the timeout and the team tree.
- [Assign](./assign.md) covers the immediate return and the later result message.
- [Send message](./send-message.md) covers the queue, oldest-first delivery and the default recipient.
- [Guards](./guards.md) covers the depth cap, the allow-list and the loopback Host and Origin check.
- [Permissions](./permissions.md) covers child requests staying on the child and a message never counting as consent.
- [Disable and enable](./reapply.md) covers agent comms turned off and on inside one running server: a message that waited through it and an assign child that kept running.
- [User-started assign and send message](./user-actions.md) covers the routes behind the context menus: a sub-session started by the user, a user message to a session that S may address, their guards and the durable queue, and rename.
- [Restart](./restart.md) covers the durable queue: a SIGKILL before delivery, a kill between the transcript write and the prompt, an assign result lost in a restart, and a receiver deleted while the server is down.
- [User queue and agent messages](./user-queue.md) covers a message the user sends to a running session: steered into the turn at once when the receiver takes input mid-turn (no user queue, the agent message still waits for the turn end), queued by default for an agent without steering, sent before the agent messages waiting for it when queued, paused at Stop and resumed by the user (which then lifts the hold), no change to the hold when it was removed, and the same order after a SIGKILL. `$S/queue.sh` runs it.
- [Stop](./stop.md) covers Stop on a session that started children or has messages waiting: the children of that turn stop with it, a child from an earlier turn does not, a user message steered into the turn leaves no queue behind, waiting messages are held and delivered after the user's next prompt, also across a SIGKILL.
