# Mishu server verification map

This directory is the maintained source for verifying what a client of the Mishu server can do. Read this index, then use the matching feature file as the recipe.

## Baseline preconditions

- A run started with `scripts/launch.sh` and checked with `scripts/doctor.sh` (all lines `ok`).
- The server is the dev server, so the registry includes the fake agent.
- Start each recipe from a session of its own. Create it in the recipe, and do not reuse one from another feature.
- Never drive an instance that was not started by this verification run.

## Driving conventions

- `S=.claude/skills/verify-mishu-server/scripts` and `. .scratch/verify-server/current.env` before the recipes.
- Create sessions with `agent` `fake` and `cwd` `/tmp`. The fake agent never touches `cwd`.
- The fake agent picks its behaviour from the prompt text: `pong` replies "pong"; a prompt containing `edit` asks for permission; `slow` streams for about 2 s; `orphan` leaves a tool open; `big` makes a 2500-character tool output; `title` sets the session title; `fail` makes the prompt fail; `crash` kills the adapter; `ask now wait`, `ask now abandon`, `ask after-stop wait` and `ask after-stop abandon` ask for permission, either at once or only after the agent has read Stop, and either wait for the answer or end the turn without it; `ignore-stop <ms>` keeps streaming a tool call, thought and message chunks for <ms> after Stop; `run-shell <command>` runs the command through `/bin/sh` as a tool and kills it when cancelled.
- Use `wait-status.sh` instead of fixed sleeps.

## Proof and skip reporting

- Every proof keeps the request, status and body from `call.sh`, and for stream features the raw `sse.sh` transcript.
- Mutations get a second view: `GET /api/sessions`, or the stored files under `$MISHU_VERIFY_DATA/sessions/`.
- Record the feature ID with each artifact by naming the SSE capture after it, such as `sse-permissions-allow`.
- Report an unreachable path with the attempted command and the unmet precondition.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with curl helpers`, `Gotchas`.

## Features

- [Sessions](./sessions.md) covers create, list, seen and unseen, and persistence across a server restart.
- [Prompt streaming](./prompt-streaming.md) covers a streamed reply, cancel, and a tool that is closed when the turn ends.
- [Stop](./stop.md) covers pressing Stop in a stream and in a tool call: idle at once, the closing `cancelled` status as the last event with nothing after it, the next prompt running clean, the tool process gone, and a second Stop changing nothing. `$S/stop.sh` runs it.
- [Send while the agent works](./queue.md) covers a message sent during a turn: queued with 202, listed as `unsent`, changed or removed, sent after the turn one per turn in order, paused at Stop and resumed by the user, kept on disk across a restart, and a failing send answering with the server's reason. `$S/queue.sh` runs it.
- [A2UI surfaces](./a2ui.md) covers `show_ui` over the per-session MCP server (a valid call appends a `ui` event, an invalid one answers a tool error with the JSON pointer, a duplicate or unknown surface and `callRendererFunction` are refused), updates and deletes on the same surface, `POST /api/a2ui/sessions/:id/actions` (a turn when idle, queued with the `a2ui` origin during a turn, 409 for a surface that is not shown) and replay after a restart. `$S/a2ui.sh` runs it.
- [Permissions](./permissions.md) covers an approval request answered by option kind, allow and reject.
- [SSE resume](./sse-resume.md) covers resuming by Last-Event-ID, the stale cursor reset, and heartbeats.
- [Agents registry](./agents-registry.md) covers the agent list, install status and cached capabilities.
- [Data-dir lock](./data-dir-lock.md) covers the refusal of a second server on one data dir and the release of the lock on stop and on SIGKILL.
- [Search](./search.md) covers `GET /api/search`: English and Chinese hits with marked snippets, a two-character query through LIKE, titles, restart, rebuild after deleting `search.db`, and a removed session.
- [Terminals](./terminals.md) covers the per-session pty: create in the session folder, input, replay with a cursor, resize, ticket and loopback guards, kill on terminal delete, session delete and server stop, and the display terminal of a tool call.
- [Codex failure events](./codex-failure.md) covers a Codex failure sent as text: one `error` event with the message id it quotes, the warning as a notice and a `pick-model` hint, replayed after a restart.
- [Size of a Codex request](./codex-request-size.md) covers counting the tokens of a Codex request through a local capture server, and how many of them Mishu adds.
- [Corrupt line](./corrupt-line.md) covers one damaged line in a session's event file: the session stays listed, the other events keep their seq, the line shows as an error marker, and the original file is saved.
- [Real Codex](./real-codex.md) covers Codex through the real adapter: pong, strict mode with Allow once and Reject, the model across a restart, and Codex as the child of a handoff. It is gated by `MISHU_REAL_CODEX=1`; `MISHU_CODEX_TARGET=fake` rehearses it offline.
- [Pi](./real-pi.md) covers Pi through the Pi SDK: the registry entry, pong, thinking, the agent-comms tools over HTTP MCP, a handoff, Ask first with Allow and Reject, a load after a restart, the login message, and the proof that it reads the user's own `~/.pi/agent`. The scripted model rehearses it with no login; `MISHU_PI_TARGET=real` uses the user's setup.
- [Image attachments](./attachments.md) covers the upload route and its limits, sending images by id, an agent that rejects them, reload with no `data:` text, session delete and the startup sweep. `real-images.sh` sends one image to real Claude and real Codex, gated by `MISHU_REAL_CLAUDE=1` and `MISHU_REAL_CODEX=1`.
- [Agent config options](./agent-config.md) covers the advertised options on the session, `POST /config` returning the agent's options, the confirmed value, restore in the agent's order after a restart, defaults for a new session, the effort carrying between agents and the mode.
- [Headless server](./headless.md) covers running the server alone with a password (loopback by default, 0.0.0.0 only with `MISHU_VERIFY_LAN=1`): the refusal to start without one, the 401 for every route without a session, login, the HttpOnly cookie, a fake-agent turn over the address under test, logout and the rate limit.
- [Markdown preview routes](./markdown.md) covers `markdowns`, `markdown` and `media` of a session folder: the list in mtime order with `.gitignore` honored and the cap of 300, text and the `known` stamp, a changed file read again, 400 for a non-Markdown, binary or oversize file, 403 for `..`, an absolute path, a symlink and a symlinked folder out, 404 for a missing file or session, and images with their type, nosniff and a sandbox policy.
- [Open-network mode](./open-network.md) covers `MISHU_AUTH=none` with `MISHU_PUBLIC_URL`: every screen from the LAN address, a wrong Host or Origin still refused, adding a plugin from a folder still closed, and loopback-only for a server without a password and without that mode. It is driven from the LAN address only with `MISHU_VERIFY_LAN=1`.
- [Composer files and completion](./composer-files.md) covers PDF attachments (upload, sniff, the 25 MiB cap, send as a `resource_link`, replay, delete), `GET /api/files` for `@` mentions (git-ignored files left out, ranking, limit, fallback walk, loopback rule), sending `mentions` and the refusal of paths that escape the folder, and the agent's slash commands (`commands` event, `GET /api/agents/:id/commands`). `real-composer-files.sh` has one real agent read an uploaded PDF and an `@` file, gated by `MISHU_REAL_<AGENT>=1`; `fake` rehearses it offline.
- [Edit, rewind and retry](./branch.md) covers `POST /api/sessions/:id/branch` (edit, rewind with or without files, retry), the preview and undo routes, the refusals, and the carried log across a restart with SSE resume. `branch.sh` runs it against the fake agent (`MISHU_FAKE_FORK=1`) and, gated by `MISHU_REAL_<AGENT>=1`, against each real agent, asking the agent what the earlier message said.
- [Import an existing agent session](./import.md) covers `GET /api/agents/:id/importable` (the agent's own session list across its pages, newest first, the folder filter, `recentlyActive`, `imported`, `store`) and `POST /api/sessions/import` (201 with the past conversation and an `imported` event, 200 for the same session again or at the same time, prompts that reach the same native session across a restart, the agent's file never changed or deleted by Mishu, Rewind before the import with files unavailable, the plain-sentence errors, global search). `$S/import.sh` runs it against the fake agent (`MISHU_FAKE_LIST=1 MISHU_FAKE_FORK=1 MISHU_FAKE_LIST_PAGE=2`); `$S/seed-external.sh` seeds a session the way the agent's own app would.
