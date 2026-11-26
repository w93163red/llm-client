# Agents registry

A client lists the agents Mishu can drive, sees which are installed on this machine, and sees what each adapter reported about itself once it has started.

## Sub-features

- `agents-list` lists `claude`, `codex`, `opencode`, `dsh`, `pi` and, in dev, `fake`, with launch command and args.
- `agents-install` reports `installed` true or false from the binary's presence on `PATH`.
- `agents-capabilities` shows the capabilities an adapter reported after a session started it.
- `agents-install-route` `POST /api/agents/<id>/install` answers 409 for an agent Mishu does not install (everything in dev mode, where `npx` is the launcher) and 404 for an unknown id. In a packaged app it starts the install and `GET /api/agents` shows `install.state`; `verify-mishu-package` drives that.
- `agents-unavailable` refuses to create a session for an agent that is not installed, with a 502.

## How to get to it (user POV)

- `GET /api/agents`.
- `POST /api/sessions` with an agent id.

## Driving it with curl helpers

Preconditions:

- `launch.sh` and `doctor.sh` passed.

- **List.** Run `$S/call.sh GET /api/agents`. The ids are `claude, codex, opencode, dsh, pi, fake` in that order. `claude` has `npx -y @agentclientprotocol/claude-agent-acp@0.106.0`, `codex` has `npx -y @agentclientprotocol/codex-acp@2.6.0`, `opencode` has `opencode acp`, `dsh` has `dsh --profile acp`, and `pi` has the server's own Node and the in-repo Pi agent (`packages/pi-agent/src/main.ts`, or `pi-agent.mjs` in a packaged app) with the strict mode `session-mode` `ask`. `claude` has `envDropPatterns` `["CLAUDECODE","CLAUDE_CODE_*"]`.
- **Install status.** `fake` shows `installed` true. The others show what the machine has: compare with `command -v opencode`, `command -v dsh` and `command -v npx` (an agent run through `npx` counts as installed when `npx` is on `PATH`; `pi` is always installed, because the server's Node runs it).
- **Capabilities.** Before any session `fake` has no `capabilities`. Create a session as in `sessions.md`, run `GET /api/agents` again, and `fake` now has `capabilities` with `loadSession` true. The cache file `$MISHU_VERIFY_DATA/agent-capabilities.json` holds the same value.
- **Install route.** In dev no agent carries an `install` field. Run `EXPECT=409 $S/call.sh POST /api/agents/codex/install '{}'` and `EXPECT=404 $S/call.sh POST /api/agents/nope/install '{}'`.
- **Unavailable.** If `command -v dsh` prints nothing, run `EXPECT=502 $S/call.sh POST /api/sessions '{"agent":"dsh","cwd":"/tmp"}'`. The body is `{"error":{"code":"agent-unavailable","message":"dsh is not installed"}}`. If `dsh` is installed on this machine, report this sub-feature as not reachable, with that precondition, and do not substitute another agent.

## Gotchas

- `installed` checks the command on `PATH`, not that the agent can log in or answer.
- The `fake` entry exists only when the server runs with `MISHU_DEV_FAKE_AGENT=1`. `npm run dev:server` sets it.
- Capabilities appear only after an adapter has been started, and then persist across restarts.
