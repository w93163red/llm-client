# Handoff

An agent asks Mishu to start another agent on a task and waits. Mishu creates a child session (with the caller as `parent`), waits for the child's turn to end and gives the child's final text back as the tool result. The default wait is 600 s, the maximum 3600 s.

## Sub-features

- `handoff-return` returns the child's final text to the caller.
- `handoff-tree` records the parent and shows the tree at `/api/comms/teams`.
- `handoff-framed` gives the child a task that names the caller and says it is not from the user.
- `handoff-timeout` cancels the child and refuses when `timeout_seconds` passes first.

## How to get to it (user POV)

- An agent in any session calls the MCP tool `handoff` with `agent`, `prompt`, optional `timeout_seconds` and `cwd`.
- The user sees the child in the sessions list and the tree at `GET /api/comms/teams`.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `scripts/drive.sh handoff`. By hand: create a root `$ROOT`, then `$S/call.sh POST /api/sessions/$ROOT/prompt '{"text":"call handoff {\"agent\":\"fake\",\"prompt\":\"pong\"}"}'` and `$S/wait-status.sh $ROOT idle`.
- **Return.** `$S/sse.sh $ROOT handoff-root 1`. The last `assistant` event reads `tool handoff returned: pong`. The transcript has a `tool.start` titled `mcp handoff`.
- **Tree.** `$S/call.sh GET /api/comms/teams`. The root has one child at depth 1 with the same id as the session whose `parent` is `$ROOT` in `GET /api/sessions`.
- **Framed task.** The child's first `user` event starts with `Task from agent session $ROOT (fake), sent through Mishu.`
- **Timeout.** Prompt `call handoff {"agent":"fake","prompt":"slow","timeout_seconds":1}`. The assistant text is `tool handoff failed: handoff to session <child> (fake) did not finish within 1 s; the child was cancelled.` and the child's last status has `"stopReason":"cancelled"`. `drive.sh` does not run this one; it is covered by `plugins/agent-comms/test/comms.test.ts`.

## Gotchas

- A `timeout_seconds` above 3600 is a schema error, and no session is created.
- Many agents give MCP tools their own timeout, often shorter than 600 s. Long work belongs in `assign`.
