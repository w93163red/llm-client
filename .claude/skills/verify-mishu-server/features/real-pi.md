# Pi

Pi runs as an ACP agent that Mishu carries (`packages/pi-agent`, on the official Pi SDK). A Pi session answers, streams its thinking, lists and calls the agent-comms tools over HTTP MCP, asks before it changes a file when started in Ask first, and loads again after a server restart without repeating what the transcript holds. The models, the endpoint and the logins come from the user's own Pi setup, never from Mishu.

## Sub-features

- `registry` reads the `pi` entry: it runs on the server's own Node, needs no install and has the strict mode `session-mode` `ask`.
- `pong` starts a session, gets `pong` in deltas with `end_turn`, and reads what `initialize` declared (`loadSession`, images, HTTP MCP, no SSE) and the session's model and mode options.
- `thinking` shows thought chunks arriving as `reasoning.delta` events before the answer.
- `comms` has Pi call `list_agents` on the injected `mishu-agent-comms` server, and checks the tool row and Mishu's own listing in its result.
- `handoff` has Pi hand a task to the fake agent and get its answer, with the child session under the Pi session.
- `allow` and `reject` start a session in Ask first, ask for a write, answer `allow_once` or `reject_once`, and check the file, the tool row and its diff.
- `restart` restarts the server, prompts the session (a `session/load`), and checks that no user message, assistant message or tool call is repeated and that Ask first is kept.
- `no-login` starts a session with an empty Pi folder and gets an `agent-unavailable` answer that says how to log in.
- `default-dir` runs the agent with no override of Pi's folder and proves it reads the user's `~/.pi/agent` and leaves it unchanged.

## How to get to it (user POV)

- Choose Pi in the agent picker of the new-session screen. Switch on `Ask before edits` to start in Ask first.
- The model and the thinking level are config options of the session (`POST /api/sessions/:id/config`), taken from Pi's own setup.

## Driving it with curl helpers

Preconditions: `S=.claude/skills/verify-mishu-server/scripts`, and `MISHU_VERIFY_EVIDENCE_ROOT` set when the evidence should go elsewhere. Every run keeps Pi's folder in the scratch HOME (`isolationEnv` sets `PI_CODING_AGENT_DIR`), so nothing reaches `~/.pi`.

- **Scripted model (no login, no network).** `MISHU_PI_AGENT_ENTRY=$PWD/packages/pi-agent/src/faux-main.ts PI_OFFLINE=1 $S/launch.sh`, then `$S/doctor.sh`, then `MISHU_PI_TARGET=scripted $S/real-pi.sh`, then `$S/cleanup.sh`. The scripted model runs inside the real Pi SDK. It reads directives from the prompt: `call-tool <name> <json>` calls a tool, `think <text>` thinks first, `long` writes a very long answer. `MISHU_PI_STEPS="pong comms"` runs only some steps.
- **The user's own Pi setup.** Launch with no override, then `MISHU_PI_TARGET=real $S/real-pi.sh`. The script copies `models.json` and `settings.json` (never `auth.json`) from `${MISHU_PI_CONFIG_FROM:-~/.pi/agent}` into the scratch Pi folder, so the sessions pile up in the scratch folder and not in `~/.pi/agent`. A turn spends the model's quota; the full run is about nine turns. A model that does not call tools on request fails `comms` or `allow`; the script reports that as a FAIL and does not skip it.
- **No login.** Launch with no override and no scripted entry, then `MISHU_PI_TARGET=no-login $S/real-pi.sh`.
- **Default folder.** `node $S/pi-default-dir.ts <evidence-dir>` needs no server. It starts the agent with no `PI_CODING_AGENT_DIR`, keeps only Pi's session folder in scratch (`PI_CODING_AGENT_SESSION_DIR`), runs one real turn, compares the file list, sizes and times of `~/.pi/agent` before and after, and searches the repo for the provider, model and endpoint names in that folder's files. It reads `models.json` and `settings.json` and writes nothing there.
- **Evidence.** `real-pi-summary.txt` has one `PASS` or `FAIL` line per check. `pong.jsonl`, `thinking.jsonl`, `comms.jsonl`, `handoff.jsonl`, `allow.jsonl`, `reject.jsonl`, `before-restart.jsonl` and `after-restart.jsonl` are the transcripts, and `sse-*.txt` the raw frames.

## Gotchas

- The scripted entry replaces the `pi` entry's script only: the Pi SDK, the MCP client, the permission gate, the session files and `session/load` are the real ones.
- Pi sessions live in Pi's session folder (`sessions/` of the Pi folder, or `PI_CODING_AGENT_SESSION_DIR`, or `sessionDir` in `settings.json`). A run that sets `PI_CODING_AGENT_DIR` to a scratch folder keeps them there.
- `session/load` needs the same folder the session was created in, so a restart check must keep the Pi folder and the working folder.
- Ask first also asks for a tool a script makes only once: a call a `codemode` script makes inside an approved script does not ask again.
