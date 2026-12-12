# Agent install

A packaged app has no bunx on PATH. The first time the user picks Claude Code or Codex, Mishu installs the pinned ACP adapter into its own folder with the bundled bun (`bun add`), and runs it with the bundled node, shows progress in the agent picker, and shows the error if it fails.

## Sub-features

- `install-states` `GET /api/agents` lists `claude` and `codex` with `install.state` of `missing`, `installing`, `failed` or `ready`.
- `install-route` `POST /api/agents/<id>/install` answers 202 and installs in the background; an agent Mishu does not install answers 409.
- `refuse-uninstalled` a session on an uninstalled managed agent is refused with "not installed yet".
- `user-cli` when the user already has `claude` or `codex` on PATH or in the usual folders, the adapter is installed without its bundled CLI and pointed at the user's with `CLAUDE_CODE_EXECUTABLE` or `CODEX_PATH`.
- `fake-agent` the test agent is not in the release bundle (see SKILL.md).

## How to get to it (user POV)

- New session, agent picker, click an agent tagged "Not installed". Its line shows the bun output while it installs, then it is selected. A failure shows the bun error in red with a retry on click.

## Driving it with the scripts

- `MISHU_PACKAGE_REAL_INSTALL=1 $S/drive.sh adapter` installs codex-acp 2.6.0 from the real registry (registry.npmjs.org) (downloads about 150 MB because the scratch HOME has no codex), waits up to 15 minutes, then checks that the adapter answered `initialize` and that a codex session either starts or is refused by the adapter itself with "Authentication required" (the scratch HOME has no Codex login). `adapter-progress.log` holds each state change.
- `$S/drive.sh agent` runs a fake-agent turn.

## Gotchas

- The adapter install is the only check that needs the network, and it spends no model quota. The adapter reports the missing login itself, so a refusal with "Authentication required" proves the installed adapter ran and spoke ACP.
- `MISHU_EXTRA_PATH_DIRS=/nonexistent` keeps the run from picking up a codex or claude from `/opt/homebrew/bin` or `~/.local/bin` through the server's own extra folders. The login shell's PATH (see login-env.md) still adds whatever `/etc/paths` and `/etc/paths.d` name, such as `/opt/homebrew/bin`; the scratch HOME's rc files add nothing else.
- The picker's install UI is covered by web unit tests; this skill drives the HTTP route, not the clicks.
