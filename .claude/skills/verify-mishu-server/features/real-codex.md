# Real Codex

Mishu drives the real Codex adapter (`@agentclientprotocol/codex-acp`) through the same API as any other agent. A session with Codex answers, asks before it changes a file when started in strict mode, keeps the chosen model across a server restart, and can be the child of an agent-comms handoff. This feature spends the user's Codex quota, so it never runs unless `MISHU_REAL_CODEX=1` is set. `MISHU_CODEX_TARGET=fake` runs the same script against the codex profile of the fake agent, with no network.

## Sub-features

- `pong` creates a Codex session and gets the streamed word `pong` and `end_turn`.
- `allow` starts a session with the registry's strict mode (`read-only`), asks for a shell write, sees the approval card with `allow_once` and `reject_once`, answers `allow_once`, and finds the file.
- `reject` does the same and answers `reject_once`: the file stays absent, the turn is idle, no tool is left unfinished and the tool ended not ok.
- `model` sets the model through `POST /api/sessions/:id/config`, restarts the server, prompts the session (a `session/load`), and proves from the agent's own rollout that the next turn ran on the chosen model.
- `handoff` has a fake-agent parent hand a task to Codex. The parent gets Codex's answer, the child is a `codex` session under the parent, and Codex calls `list_agents` on the injected `mishu-agent-comms` HTTP MCP server.

## How to get to it (user POV)

- Choose Codex on the welcome screen. Switch on `Ask before edits` to start in strict mode.
- The model is a config option; `POST /api/sessions/:id/config {"configId":"model","value":"<id>"}`.
- An agent in another session calls the MCP tool `handoff` with `agent` `codex`.

## Driving it with curl helpers

Preconditions: `codex` is installed (`GET /api/agents` shows `installed: true`) and logged in. Nothing here reads or copies `~/.codex/auth.json`.

- **Offline rehearsal.** `MISHU_DEV_FAKE_CODEX=1 $S/launch.sh`, then `MISHU_CODEX_TARGET=fake $S/real-codex.sh`, then `$S/cleanup.sh`. Expect `0 failed`. Only `launch.sh` needs the variable: it records it in `current.env` and `restart.sh` reuses it.
- **Real run.** Launch with `MISHU_VERIFY_REAL_AGENTS=1` (a scratch `HOME` has no Codex login). If the account's tokens-per-minute limit rejects the default model, launch with `CODEX_CONFIG='{"model":"gpt-6-luna","model_reasoning_effort":"low"}'` so every Codex session, including a handoff child, starts on a small model. Then `MISHU_REAL_CODEX=1 $S/real-codex.sh`. `MISHU_CODEX_STEPS="allow handoff"` runs only those steps; `MISHU_CODEX_MODEL` picks the model for the `model` step; `MISHU_CODEX_TURN_SECONDS` bounds one turn.
- **Evidence.** `real-codex-summary.txt` has one `PASS` or `FAIL` line per check. `pong.jsonl`, `allow.jsonl`, `reject.jsonl`, `model.jsonl`, `handoff-parent.jsonl` and `handoff-child.jsonl` are the transcripts, and `sse-*.txt` the raw frames.
- **Model proof.** The script reads only the `model` field of the last `turn_context` in `~/.codex/sessions/**/rollout-*<agentSessionId>.jsonl`.

## Gotchas

- A real run is about five turns. A turn that fails on a rate limit still counts against what you meant to spend.
- Codex denies a patch in `read-only` mode without asking, and asks only before a shell command, so the edit prompt names one.
- Codex resets the model, the reasoning effort and the mode to its defaults on `session/load`. Mishu sends the stored ones again after every load.
- A session that was never prompted has no rollout, so Codex refuses to load it. Mishu starts a fresh agent session for it.
- Codex's MCP tool timeout is 60 s by default, so a Codex parent should use `assign` for work that takes longer.
