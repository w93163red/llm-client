# Mishu shell verification map

This directory is the maintained source for verifying what a user of the desktop shell gets. Read this index, then use the matching feature file as the recipe.

## Baseline preconditions

- `apps/shell/build/Mishu.app` built from the current Go sources (`npm run build:shell`).
- A run started with `scripts/launch.sh` and checked with `scripts/doctor.sh` (all lines `ok`).
- Never drive a shell that was not started by this verification run.

## Driving conventions

- `S=.claude/skills/verify-mishu-shell/scripts`; state is read from `.scratch/verify-shell/current.env`.
- The launch URL (with the secret) comes from `shell-state.json` in the run's data dir.
- Use `wait_until`-style polling (built into `drive.sh`), never fixed sleeps.
- The window and `shell-state.json` appear before the shell's Node server does (`serverPort` is 0 until it is up). A script that starts the app itself with `start_app` and then calls the server or reads its pid waits with `wait_until 30 server_up` first. `launch.sh` already waits.
- Scenarios that end the run (`quit`, `orphan`) are the last step of their run.

## Proof and skip reporting

- Every scenario appends PASS or FAIL lines to `drive.log`; raw headers and SSE timing are kept next to it.
- Report what the checks cannot see as not verified: page pixels, the tray menu opened on screen, the dialog drawn on screen. Their labels and texts are pinned by Go tests in `apps/shell`.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with the scripts`, `Gotchas`.

## Features

- [Front door](./front-door.md) covers the per-launch secret, the 302 cookie, refusal without it, loopback-only binding and SSE flushing.
- [Supervisor](./supervisor.md) covers readiness, restart on a new port after kill -9, process groups, and the server dying with the shell.
- [Lifecycle](./lifecycle.md) covers the single-instance lock and quit leaving nothing behind.
- [Window](./window.md) covers the WKWebView window, hide on close, tray and the quit confirmation.
- [Folder chooser](./folder-chooser.md) covers the page's Browse button reaching the native macOS open panel through the front door, its refusals, a shell without a window, and the folder listing behind the cookie.
