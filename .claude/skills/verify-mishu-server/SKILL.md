---
name: verify-mishu-server
description: Use to prove the Mishu server works by driving its real HTTP and SSE API with curl against the fake ACP agent. Launches `bun run dev:server` on a free port with a throwaway data dir, runs a doctor check, drives sessions, prompt streaming, permissions, SSE resume, the agents registry, global search, image and PDF attachments, the Markdown preview routes, `@` file mentions and slash commands of the composer, a message sent while the agent works (sent at once to an agent that takes input mid-turn, queued otherwise, and what Stop does to each), the per-session terminals and the headless server with a password (loopback only unless `MISHU_VERIFY_LAN=1`), saves evidence, and cleans up only what it started. Reach for it after any change under apps/server, plugins/acp-runtime, packages/acp-fake-agent or the protocol API types.
---

# Verify the Mishu server

Mishu's server (`apps/server`) is a plain Node HTTP server. A user, or the web client, touches it through a JSON API and one SSE stream per session. This skill starts a real instance, drives that API with `curl`, and keeps the responses and SSE transcripts as proof. The agent behind it is the scripted fake ACP agent (`packages/acp-fake-agent`), so a run needs no login and no network.

Prerequisites on the machine: `node` 24 or newer, `bun`, `curl`, `jq`, `lsof`, `perl` (millisecond clock of `stop.sh`). Run every command from any directory inside the repo; the scripts find the repo themselves.

All scripts live in `.claude/skills/verify-mishu-server/scripts/`. In the commands below, `S` means that directory:

```bash
S=.claude/skills/verify-mishu-server/scripts
```

## Isolation

Each run gets its own port (a free one, picked at launch) and its own data dir under `.scratch/verify-server/<timestamp>/data` (gitignored). Two runs cannot share state. `launch.sh` refuses to start while a run is recorded as alive, and every other script drives only the instance recorded in `.scratch/verify-server/current.env`. Never point these scripts at a server you did not start with `launch.sh`.

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the data dir, the skill library or a publish folder is outside `$MISHU_VERIFY_SCRATCH`. `real-codex.sh` and `real-images.sh` refuse a server that was not launched with `MISHU_VERIFY_REAL_AGENTS=1`. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## Launch

```bash
$S/launch.sh
```

This runs `bun run dev:server` (which sets `MISHU_DEV_FAKE_AGENT=1`) with `MISHU_DATA_DIR` and `MISHU_PORT` set to the run's own values. It polls `GET /api/agents` for up to 20 s and prints `ready: http://127.0.0.1:<port> (pid <pid>)`, the evidence dir and the data dir. The server log goes to `<evidence>/server.log`; its first line reads `Mishu server listening on http://127.0.0.1:<port> (data in <dir>)`.

If it exits early, `launch.sh` prints the log and exits 1. Fix the cause, then run `$S/cleanup.sh` before trying again. The picked port is released before the server binds it. When a stranger takes it in between and the server dies with `EADDRINUSE`, `launch.sh` picks again, up to five times. To rehearse that, run it with `MISHU_VERIFY_PORT_PICKER=$PWD/scripts/verify/steal-port-picker.ts` and `MISHU_VERIFY_PICKER_STATE=<scratch dir>`: the first pick is taken 100 ms later, and stderr shows `a port was taken after it was picked` before the run comes up. Once the server answers, `await_server` (`scripts/verify/common.sh`) runs `scripts/verify/loopback.ts tree <pid>` and kills the server with exit 1 when any process of it listens beyond loopback; `MISHU_VERIFY_LAN=1` is the only allowance. `restart.sh` and agent comms' `relaunch.sh` go through the same function.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Run it first, and again whenever a result looks odd. It checks that the recorded pid is alive, that the port is listened on by our own process tree (not a stranger on a recycled port), that `GET /api/agents` answers with the registry `claude, codex, opencode, dsh, pi, fake`, that the fake agent shows `installed: true`, that the server log names our data dir, and that an unknown route answers 404. Exit code 0 means worth driving. Any `FAIL` line means stop and fix or relaunch.

## Drive

Read `features/README.md`, then the feature file that matches the change. Each file lists exact commands. The helpers:

- `$S/call.sh METHOD PATH [JSON]` sends one request and saves request, status and body as numbered files in the evidence dir. Stdout is the body; the status line goes to stderr. `EXPECT=404 $S/call.sh ...` requires a specific status.
- `$S/wait-status.sh SESSION_ID STATUS [SECONDS]` waits until `GET /api/sessions` shows that live status.
- `$S/sse.sh SESSION_ID NAME [SECONDS] [LAST_EVENT_ID]` reads the event stream and saves the raw frames as `sse-NAME.txt`.
- `$S/restart.sh` stops our server and starts a new one on the same port and data dir (and the same `MISHU_DEV_FAKE_CODEX`, `MISHU_DEV_FAKE_MODES` and `MISHU_FAKE_COMMANDS`, which `launch.sh` records in `current.env`, with `MISHU_FAKE_LIST`, `MISHU_FAKE_LIST_PAGE` and `MISHU_FAKE_FORK`; `MISHU_VERIFY_UNSET="NAME ..."` leaves those variables out of that one restart), to prove state survives a restart and that old cursors reset. Arguments after `restart.sh` run as a command while the server is stopped.

A minimal pass over the main path:

```bash
. .scratch/verify-server/current.env            # gives $MISHU_VERIFY_URL and $MISHU_VERIFY_EVID
ID=$($S/call.sh POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"verify"}' 2>/dev/null | jq -r .id)
$S/call.sh POST /api/sessions/$ID/prompt '{"text":"pong"}'
$S/wait-status.sh $ID idle
$S/sse.sh $ID pong 2
```

The features cover: sessions, prompt streaming, permissions, SSE resume, agents registry, search, the data-dir lock, a corrupt line in an event file, image attachments (`$S/attachments.sh` runs them all), terminals (`$S/terminals.sh` runs the whole recipe, with `terminal-ws.ts` as the WebSocket client), agent config options and real Codex.

`$S/corrupt-line.sh` runs the `corrupt-line` scenario end to end: it writes a session, damages one middle line on disk while the server is stopped (`restart.sh` takes a command to run in that window), starts the server and checks that the session is listed and its other events are served over the API and SSE. It prints `PASS` or `FAIL` per check.

`$S/search.sh` runs the whole search feature as checks: English and Chinese hits (3 and 2 characters), a title hit, a restart, a deleted `search.db` rebuilt from the event files, and a removed session. `MISHU_VERIFY_RM="<paths relative to the data dir>" $S/restart.sh` removes files while the server is stopped; that is the only way these scripts touch the data dir.

`$S/agent-config.sh` drives the config options end to end (stored options, the confirmed value, restore in the agent's order after a restart, defaults, the effort carrying between agents, the mode, the model route and a session created with a `model`). Launch with `MISHU_DEV_FAKE_CODEX=1 MISHU_DEV_FAKE_MODES=1`; read `features/agent-config.md`.

## Stop

`$S/branch.sh fake|claude|codex|opencode|pi` drives edit, rewind (with and without files), retry, the refusals and a restart through the HTTP API and asks the agent what the earlier message said; launch with `MISHU_FAKE_FORK=1` for the fake agent. Read `features/branch.md`.

`$S/checkpoints.sh` drives the cleanup of the file snapshots behind Rewind (it launches its own server with `MISHU_FAKE_FORK=1`): nine sessions over three working folders, 71 turns that write 110 KB of random data each, a rewind with files (the undo point), a branch of a session that is then deleted, five sessions deleted, one working folder removed, one session archived and one aged on disk, then a restart with `MISHU_DEV_CHECKPOINT_CLEANUP_MS=1000`. It checks the size line in the server log, that the store shrank and holds no loose objects, that `git fsck` is clean, that every remaining rewind point restores the exact files while the cleanup keeps running, that the undo point and the points carried from a deleted source still work, and that an archived or aged session says its files were cleaned up, refuses a file restore with 409 and still rewinds the conversation.

`$S/stop.sh` drives Stop against the fake agent in the middle of a stream (`ignore-stop 2500`) and of a tool call (`run-shell sleep 3<5 digits>`): the session reads idle right after Stop, the closing `cancelled` status stays the last event 3.5 s later with no delta, message, reasoning, tool, plan or usage event after it, a `pong` sent after Stop (also at once) shows only `pong`, the sleep process is gone within 3 s with its tool row `ok:false`, and a second Stop changes nothing. Two more flows send a message to the streaming turn: a message sent now is steered into it (answer `steered: true`, the agent's reply in the log) and Stop still ends the turn at once, and beside a message sent with `deliver: "queue"` it leaves the queue alone: Stop pauses only the queued message, nothing starts for 3.5 s, and `resume-queue` sends it. A `pong` sent at once after Stop on the idle session just starts a turn (neither steered nor queued). It prints `PASS` or `FAIL` per check, writes `stop-summary.txt` and exits 1 on any `FAIL`. Read `features/stop.md`.

## A2UI surfaces

`$S/a2ui.sh` drives the `show_ui` MCP tool of the `a2ui` plugin and the action route end to end against the fake agent (read `features/a2ui.md`): a valid call appends a `ui` event, an invalid call, a second `createSurface`, an update for an unknown surface and `callRendererFunction` answer a tool error and append nothing, an update and a delete land on the same surface, `POST /api/a2ui/sessions/:id/actions` starts a turn on an idle session and queues with the `a2ui` origin during one, a deleted surface refuses with 409, and the events replay after a restart. It needs only a plain `launch.sh`.

## Send while the agent works

`$S/queue.sh` drives a message sent during a turn end to end. Launch with `MISHU_DEV_FAKE_MODES=1`: the `opencode` agent is then the fake without steering, and the script refuses to run without it. Send now (`PromptRequest.deliver`, default `now`): to the steerable `fake` agent a prompt sent during the run answers 202 `{ok, steered: true}` with no `queued`, the session reads `steerable: true` with an empty `unsent`, and the event log has the `user` event, its `checkpoint` and the agent's `steered: <text>` reply while the turn still runs, in that order, and exactly one turn start and one turn end; a steered message beside a waiting queue goes in at once and leaves the queue to run after the turn; text with `refuse-steer` still answers 202, then an `error` event (source app) quotes it and the turn goes on; with `deliver: "queue"`, or to an agent without steering (`opencode`, or `fake` with `MISHU_FAKE_NO_STEERING=1`, set through one restart), a message is queued. The queue path keeps its checks, run with `deliver: "queue"`: queued (202 with the message), listed as `unsent`, not yet in the transcript, sent after the turn, in order for several, changed and removed (404 with the reason once gone), paused at Stop (nothing sent, also after 3.5 s) and sent only after `resume-queue`, a message typed while paused sent first, kept in the session file across `restart.sh` and sent by the restarted server (a paused queue stays paused), and the reasons of failing sends. It prints `PASS` or `FAIL` per check, writes `queue-summary.txt` and exits 1 on any `FAIL`. Read `features/queue.md`.

## Import an existing agent session

`MISHU_FAKE_LIST=1 MISHU_FAKE_FORK=1 MISHU_FAKE_LIST_PAGE=2 $S/launch.sh`, then `$S/import.sh` drives the import end to end (read `features/import.md`): five seeded sessions in two folders listed across pages newest first with `recentlyActive` and the folder filter, one imported (201, the past conversation with the agent's own message ids, tool events, one idle status per turn, a last `imported` event), the same session again and twice at once (one Mishu session), a prompt `recall` that answers with a fact only the earlier history holds, again after `restart.sh` with no repeated history, the agent's file unchanged by import and kept when the Mishu session is deleted, Rewind before the import (files unavailable, a restore refused with its sentence, a keep fork with the earlier history only, a checkpoint again after it), the plain-sentence errors (also an agent with no list, through `MISHU_VERIFY_UNSET=MISHU_FAKE_LIST $S/restart.sh`) and global search. It prints `PASS` or `FAIL` per check, writes `import-summary.txt` and exits 1 on any `FAIL`. `$S/seed-external.sh <id> <cwd> <updatedAt-iso> <user> <assistant> [...]` writes a session into the fake agent's store as if the user had started it in the agent's own app; the web scenarios use it too.

## Headless server

`$S/headless.sh` runs the headless feature end to end (read `features/headless.md`): it refuses to start on 0.0.0.0 without a password, then starts `node apps/server/src/main.ts` with a password hash under a scratch HOME, drives login, a fake-agent turn, SSE, logout, the rate limit and an unauthenticated attempt, and stops its own server when done. It needs no `launch.sh`. It binds 127.0.0.1 only, unless `MISHU_VERIFY_LAN=1` is set, which binds 0.0.0.0 and drives the machine's LAN address; leave that off unless the user agreed to a bind on the network. `node $S/breaks-auth.ts` breaks 40 lines of the sign-in code one at a time and expects the matching unit or API test to go red (it needs a clean `git diff` of the files it touches).

## Open-network mode

`$S/open-network.sh` runs the no-password LAN mode end to end (read `features/open-network.md`): the refusals to start, a loopback server with `MISHU_AUTH=none` and no public URL, and, with `MISHU_VERIFY_LAN=1`, a 0.0.0.0 server with `MISHU_AUTH=none` and `MISHU_PUBLIC_URL` driven from the LAN address (folder list, plugin list, skill sources, event stream, a terminal with its socket, a session; a wrong Host, a foreign Origin and adding a plugin from a folder are 403). Without that variable it prints `SKIP` for the LAN part and runs the rest. It needs no `launch.sh`. `node $S/breaks-auth.ts open-network` breaks its server code one change at a time.

## Codex failures and request size

`$S/codex-failure.sh` drives the fake Codex through a token-limit failure and checks the single error event, its notice and hint, and the replay after a restart (launch with `MISHU_DEV_FAKE_CODEX=1`; read `features/codex-failure.md`). `node $S/codex-request-size.ts` counts the tokens of a real Codex request without spending quota (read `features/codex-request-size.md`).

## Real Codex

`$S/real-codex.sh` drives the real Codex adapter through the API: pong, strict mode with Allow once and Reject, a model that survives a restart, and Codex as the child of a handoff. It spends the user's Codex quota (about five turns), so it refuses to start unless `MISHU_REAL_CODEX=1` is set and the server was launched with `MISHU_VERIFY_REAL_AGENTS=1`, and nothing else in this skill, the release gate or CI sets it. `MISHU_DEV_FAKE_CODEX=1` at launch plus `MISHU_CODEX_TARGET=fake` runs the same checks against the codex profile of the fake agent. Read `features/real-codex.md` first.

## Pi

`$S/real-pi.sh` drives the Pi agent (`packages/pi-agent`, the official Pi SDK) through the API: the registry entry, pong, thinking, the agent-comms tools, a handoff, Ask first with Allow and Reject, and a load after a restart. `MISHU_PI_TARGET=scripted` (launch with `MISHU_PI_AGENT_ENTRY=<repo>/packages/pi-agent/src/faux-main.ts`) uses a scripted model inside the real SDK, with no login and no network. `MISHU_PI_TARGET=real` uses the user's own Pi setup, copied into the scratch HOME, and spends model quota. `MISHU_PI_TARGET=no-login` checks the login message. `node $S/pi-default-dir.ts <evidence-dir>` proves the agent reads `~/.pi/agent` and leaves it unchanged. Read `features/real-pi.md`.

## Markdown preview

`$S/markdown.sh` drives `markdowns`, `markdown` and `media` of a session folder: the list order, `.gitignore` rules, the cap of 300, text and the `known` stamp, a file read again after it changed, the 400, 403 and 404 answers, and the headers of an image. It makes its own folders in the run's scratch dir, creates the sessions itself and needs only `launch.sh`. Read `features/markdown.md`.

## Real images

`$S/real-images.sh codex|claude` sends one small image to the real adapter and records what it said it saw. It refuses to run unless `MISHU_REAL_CODEX=1` or `MISHU_REAL_CLAUDE=1` is set and the server was launched with `MISHU_VERIFY_REAL_AGENTS=1`. Read `features/attachments.md` first.

## Composer files and completion

`MISHU_FAKE_COMMANDS=1 $S/launch.sh`, then `$S/composer-files.sh` runs the composer feature as checks (read `features/composer-files.md`): PDF upload, sniff, cap, send, replay and delete; the file list behind `@`; a mention in a prompt and the refusal of every path that escapes the session folder; the agent's slash commands and their route across a restart. `$S/real-composer-files.sh claude|codex|opencode|pi` has one real agent read an uploaded PDF and an `@` file and quote a line from each. It refuses to run unless `MISHU_REAL_CLAUDE=1`, `MISHU_REAL_CODEX=1`, `MISHU_REAL_OPENCODE=1` or `MISHU_REAL_PI=1` is set and the server was launched with `MISHU_VERIFY_REAL_AGENTS=1` (Pi: without it, on a copy of the user's Pi config); `real-composer-files.sh fake` rehearses it offline.

## Evidence

Evidence goes to `<main checkout>/.work/verify-evidence/server/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`). A run leaves:

- `NN-<method>-<path>.request.txt`, `.status.txt` and `.response.json` for every `call.sh`;
- `sse-<name>.txt` and `sse-<name>.headers.txt` for every `sse.sh`;
- `server.log`.

Proof standards:

- Use the public routes only. Do not write into the data dir, call the runtime from a script, or use a test-only endpoint. The one exception is `corrupt-line.sh`, which damages one line of an event file while the server is stopped. The other exception is `MISHU_VERIFY_RM` on `restart.sh`, which removes files while the server is stopped.
- Capture the action and the resulting state. A prompt is proven by the SSE transcript showing the events, not by the 202 alone.
- Check the stored side effect with a second view: after a turn, `GET /api/sessions` for the status and `unseen`, and the files under `$MISHU_VERIFY_DATA/sessions/` (one `<id>.json` and one `<id>.events.jsonl`).
- The fake agent stands in for the real adapters. Everything else (HTTP, SSE, persistence, ACP over stdio) is the production path. A real-agent check is a different command: `MISHU_REAL_AGENT=claude bunx vitest run plugins/acp-runtime/test/real-agent`.
- Report a feature you could not reach with the command you tried and the unmet precondition. Do not report it as verified through another path.

## Cleanup

```bash
$S/cleanup.sh
```

It kills the recorded pid and the processes below it, never anything matched by name, confirms the port is free, removes `.scratch/verify-server/<timestamp>/` and the state file, and keeps the evidence. It prints the evidence path and file count so you can confirm the proof is still there. Run it after every attempt, including failed ones.

## Helpers

Every script in `scripts/` is executable and invoked above: `launch.sh`, `doctor.sh`, `call.sh`, `wait-status.sh`, `sse.sh`, `search.sh`, `restart.sh` (optionally followed by a command to run while the server is down), `corrupt-line.sh`, `cleanup.sh`, `attachments.sh`, `upload.sh`, `make-png.ts`, `real-images.sh`, `composer-files.sh`, `real-composer-files.sh`, `branch.sh`, `checkpoints.sh`, `make-pdf.ts`, `terminals.sh`, `terminal-ws.ts`, `stop.sh`, `markdown.sh`, `agent-config.sh`, `import.sh`, `seed-external.sh`, `headless.sh`, `open-network.sh`, `real-codex.sh`, `real-pi.sh` and `pi-default-dir.ts`. `lib.sh` is sourced by the others. `call.sh`, `wait-status.sh`, `sse.sh` and `cleanup.sh` are links to `scripts/verify/`, and the shared `scripts/verify/common.sh` (evidence root, free ports, the retry when a picked port is taken, process-tree stop) is sourced by `lib.sh`.
