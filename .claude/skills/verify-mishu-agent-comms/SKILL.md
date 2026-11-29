---
name: verify-mishu-agent-comms
description: Use to prove that agents talk to each other through Mishu. Launches the real dev server with the fake ACP agent, then drives handoff, assign, send_message, the depth cap, the allow-list, the permission rule, the loopback Host and Origin guard, the durable queue across SIGKILL restarts, the routes the context menus use (user-started assign and send message, with the same depth cap, allow-list and durable queue, and rename), Stop on a session with children and waiting messages (children of the stopped turn stop with it, held messages, across SIGKILL), the user's own message against agent messages waiting for the same session (queued, or steered into the running turn when the receiver takes input mid-turn), and agent comms disabled and enabled again through /api/plugins through the public HTTP API, using two fake agents. Reach for it after any change under plugins/agent-comms, the MCP hook in plugins/acp-runtime, the fake agent's tool directive, or the /api/comms routes.
---

# Verify Mishu agent-to-agent communication

The built-in plugin `plugins/agent-comms` runs a loopback MCP server (Streamable HTTP, 127.0.0.1, random port, a per-session token in the path) and injects it into every ACP session. An agent calls `handoff`, `assign`, `send_message` or `list_agents`, and Mishu starts or prompts another session. This skill starts a real server and lets two fake agents do exactly that, then reads the result from the public API. No login, no network.

The fake agent acts as an MCP client when a prompt line starts with `call <tool> <json>`, for example `call handoff {"agent":"fake","prompt":"pong"}`. Strict JSON nests, so a prompt can carry another directive as an escaped string. Single quotes and bare keys also work for one level.

Prerequisites: `node` 24 or newer, `npm`, `curl`, `jq`, `lsof`. All scripts are in `.claude/skills/verify-mishu-agent-comms/scripts/`; below, `S` is that directory.

```bash
S=.claude/skills/verify-mishu-agent-comms/scripts
```

## Isolation

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the data dir, the skill library or a publish folder is outside `$MISHU_VERIFY_SCRATCH`. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## Launch

```bash
$S/launch.sh
```

Runs `npm run dev:server` on a free port with a throwaway data dir under `.scratch/verify-agent-comms/<timestamp>/data` (gitignored). It prints `ready: <url> (pid <pid>)` and the evidence dir. It refuses to start while a recorded run is alive. If it fails, run `$S/cleanup.sh` before retrying. Every other script drives only the instance recorded in `.scratch/verify-agent-comms/current.env`. The picked port is released before the server binds it. When a stranger takes it in between and the server dies with `EADDRINUSE`, `launch.sh` picks again, up to five times. To rehearse that, run it with `MISHU_VERIFY_PORT_PICKER=$PWD/scripts/verify/steal-port-picker.ts` and `MISHU_VERIFY_PICKER_STATE=<scratch dir>`: the first pick is taken 100 ms later, and stderr shows `a port was taken after it was picked` before the run comes up.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Checks the recorded pid, that the fake agent is installed, that the Tasks and Messages panel tabs are registered, that `/api/comms/teams` and `/api/comms/messages` answer, and that our process tree listens on a second port bound to 127.0.0.1 only (the loopback MCP server). Any `FAIL` line means stop and relaunch.

## Drive

```bash
$S/drive.sh all
```

Each flow creates its own sessions through `POST /api/sessions`, prompts them through `POST /api/sessions/:id/prompt`, and asserts on `GET /api/sessions`, `GET /api/comms/teams`, `GET /api/comms/messages` and the SSE transcript. It prints `PASS` or `FAIL` per check and exits non-zero on any failure. Read `features/README.md` and the matching feature file for what each flow proves and for manual commands. Helpers for manual driving:

- `$S/call.sh METHOD PATH [JSON]` sends one request and saves request, status and body in the evidence dir. `EXPECT=404` requires a status.
- `$S/wait-status.sh SESSION_ID STATUS [SECONDS]` waits for a live status.
- `$S/sse.sh SESSION_ID NAME [SECONDS]` saves the raw event stream as `sse-NAME.txt`.
- `$S/loopback-port.sh` prints the loopback MCP port of our server.
- `$S/crash.sh` sends SIGKILL to our node server and every process below it, and waits until the port is free.
- `$S/relaunch.sh [--expect-exit] [NAME=value ...]` starts the server again on the same data dir and port. With `--expect-exit` it waits for the server to die, for a run with a failpoint.

The `user` flows (`user-assign`, `user-message`, `user-guards`, `user-rename`, and `user-restart` which kills the server) prove the routes behind the context menus. See `features/user-actions.md`.

The `stop` flows (`$S/stop.sh [children|earlier-child|held|held-restart|steered|depth|all]`) press Stop through `POST /api/sessions/:id/cancel` and check that the children started in that turn stop, a child from an earlier turn does not, and waiting messages are held until the user's next prompt, also across a SIGKILL; `steered` adds a user message steered into the running turn before Stop, which leaves no queue behind and does not release the held message. `drive.sh all` does not run them; run `stop.sh` on its own after `launch.sh`. See `features/stop.md`.

The `queue` flows (`$S/queue.sh [order|steer|nosteer|stop|typed|removed|restart|all]`) send the user's own message to a running session that has agent messages waiting. With `deliver: "queue"` (the `order`, `stop`, `typed`, `removed` and `restart` flows) it goes first, Stop pauses it until the user resumes it, a removed one leaves the hold, and the order survives a SIGKILL. `steer` sends it with the default `deliver` to a receiver that takes input mid-turn: it answers `steered: true`, no user queue exists, the message is in the transcript while the receiver still runs, and the agent message still waits and is delivered after the turn, after it. `nosteer` does the same to `opencode` (launch with `MISHU_DEV_FAKE_MODES=1`, the fake without steering): the user message queues by default and runs first. `drive.sh all` does not run them. See `features/user-queue.md`.

The `reapply` flows (`reapply-queued`, `reapply-assign`) disable and enable agent comms through `/api/plugins` without stopping the server. See `features/reapply.md`. The `restart` flows (`restart-queued`, `restart-commit`, `restart-assign`, `restart-gone`) kill and relaunch the server, so `all` runs them last. See `features/restart.md`.

## Evidence

Evidence goes to `<main checkout>/.work/verify-evidence/agent-comms/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`): one request, status and response file per call, `sse-*.txt` transcripts, `drive-summary.txt`, `server.log`, one `server-<n>.log` per relaunch and `crashes.txt`, which lists each SIGKILL and failpoint exit. Proof standards:

- Use public routes only. Never write into the data dir or call the runtime from a script. The one exception is `restart-gone`, which deletes a session file while the server is down, because Mishu has no delete route.
- Prove an action by the resulting state: a handoff by the caller's final assistant text and the team tree, a queued message by `GET /api/comms/messages`, not by the 202 alone.
- Everything but the agent is the production path (HTTP, SSE, persistence, the MCP server, ACP over stdio). Real agents are a different check; say so if you did not run one.
- Report a flow you could not reach with the command you tried and the unmet precondition.

## Cleanup

```bash
$S/cleanup.sh
```

Kills the recorded pid and the processes below it (never by name), confirms the API port is free, removes the scratch dir and the state file, and keeps the evidence. It prints the evidence path and file count. Run it after every attempt, including failed ones.

## Helpers

`launch.sh`, `doctor.sh`, `drive.sh`, `stop.sh`, `queue.sh`, `call.sh`, `wait-status.sh`, `sse.sh`, `loopback-port.sh`, `crash.sh`, `relaunch.sh`, `cleanup.sh` are executable and shown above. `lib.sh` is sourced by the others, and `flow-lib.sh` (the PASS and FAIL counters and the API wrappers) by `drive.sh` and `stop.sh`. `call.sh`, `wait-status.sh`, `sse.sh` and `cleanup.sh` are links to `scripts/verify/`, and the shared `scripts/verify/common.sh` (evidence root, free ports, the retry when a picked port is taken, process-tree stop) is sourced by `lib.sh`.
