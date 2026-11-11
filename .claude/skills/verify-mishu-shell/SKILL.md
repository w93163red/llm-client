---
name: verify-mishu-shell
description: Use to prove the Mishu macOS shell (apps/shell, Go + Wails v3) works. Launches the built Mishu.app binary headless or as the real app, checks the process, ports and flock, then drives the front door (no cookie refused, cookie URL gives 302 plus HttpOnly cookie), SSE flushing, the single-instance lock, kill -9 of Node (restart on a new port), quit and shell-killed cleanup, and the real window. Reach for it after any change under apps/shell, apps/server/src/main.ts startup code, or the build:shell script.
---

# Verify the Mishu shell

The shell (`apps/shell`) is a Go program. It starts the Node server in its own process group on a free 127.0.0.1 port, puts a reverse proxy in front of it that demands a per-launch secret cookie, and shows the proxy URL in a WKWebView window. This skill runs the real built binary and proves each of those behaviors from outside, with `curl`, `lsof` and `ps`. The agent behind the server is the fake ACP agent (`MISHU_DEV_FAKE_AGENT=1`), so a run needs no login and no network.

Prerequisites: macOS, `go`, `node` 24 or newer, `npm`, `curl`, `jq`, `lsof`, `perl`, and `swiftc` for the window check. Run commands from any directory in the repo. `S` means the scripts directory:

```bash
S=.claude/skills/verify-mishu-shell/scripts
```

## Isolation

Each run gets its own data dir under `.scratch/verify-shell/<timestamp>/data` (gitignored), so the shell's `~/.mishu` is never touched and the flock is the run's own. The shell picks its own free ports. `launch.sh` refuses to start while a run is recorded as alive. Every other script drives only the shell recorded in `.scratch/verify-shell/current.env`. Never point these scripts at a Mishu you did not start with `launch.sh`.

## Launch

```bash
$S/launch.sh            # headless: the binary with MISHU_SHELL_HEADLESS=1, no window
$S/launch.sh app        # the real .app through `open -n`, with a window and tray item
```

Both build `apps/shell/build/Mishu.app` first when it is missing (`npm run build:shell`). Rebuild after changing Go code. Launch waits up to 30 s for `shell-state.json` in the data dir to show a server port, then prints the shell pid, proxy port, server port, the evidence dir and the data dir. Headless mode prints `MISHU_LAUNCH_URL=...` on stdout (into `shell.stdout` in the evidence dir). The shell writes the same URL to `shell-state.json` (mode 0600); the scripts read it from there.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Run it first and whenever a result looks odd. It checks that the recorded pid is our Mishu binary, that the state file names it, that `shell.lock` is held by that pid (lsof), that the proxy port is listened on by the shell on 127.0.0.1, that the server is a child of the shell leading its own process group and listening on 127.0.0.1 on a port it owns, that a request without the cookie gets 403, and that a request with the cookie reaches the server (registry lists `fake`). In `app` mode it also checks LaunchServices reports a Foreground app. Exit 0 means worth driving; any `FAIL` line means stop.

## Drive

Read `features/README.md`, then the feature file for the change. Scenarios:

```bash
$S/drive.sh gate      # front door
$S/drive.sh sse       # SSE reaches the client as it is written
$S/drive.sh lock      # second instance refused
$S/drive.sh restart   # kill -9 Node, new port, same proxy and cookie
$S/drive.sh quit      # SIGTERM the shell: nothing left behind
$S/drive.sh all       # gate, sse, lock, restart, quit
$S/drive.sh orphan    # SIGKILL the shell: the server must still die (needs its own run)
$S/drive.sh window    # app mode only: Foreground app, WKWebView loaded the page, an on-screen window
```

`quit` and `orphan` end the run, so they come last and each needs a fresh `launch.sh`. Each check prints `PASS <what>` or `FAIL <what>` and is appended to `drive.log` in the evidence dir. The script exits 1 when any check fails.

## Evidence

```bash
$S/evidence.sh
```

Run it before cleanup. It copies `shell.log`, `server.log` and a secret-redacted `shell-state.json` into the evidence dir and writes `SUMMARY.md` and `checksums.txt`. Evidence goes to `/Users/ling/code/llm-client/.work/verify-evidence/shell/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`). A run leaves the raw header and body files of every request (`gate-*.headers.txt`, `enter.headers.txt`), `sse-timed.txt` (each SSE line with its arrival time), `drive.log`, and the logs.

Proof standards:

- Use only what a user's machine exposes: the URL in the state file, HTTP, pids, ports and the lock file. Do not edit the data dir or call into Go.
- A refusal is proved by the status code and by the request not reaching the server. An action is proved by its result: after `kill -9`, the new port answers and the old one is closed; after quit, no pid, no process-group member, no listener and no lock holder remain.
- The window check cannot read the page or click the tray or the quit dialog without Screen Recording and Accessibility grants. It proves the app is Foreground, that WKWebView fetched `/__mishu/enter` then `/` (the proxy logs each page load as `page request path=... webkit=...` into `shell.log`; `internal/proxy` tests that line), and that CoreGraphics lists an on-screen window. Report the rest (quit confirmation dialog text, tray menu, hide on close) as not verified by this skill. The count that drives the dialog is covered by Go tests.
- Report a scenario you could not reach with the command you tried and the unmet precondition.

## Cleanup

```bash
$S/cleanup.sh
```

It sends SIGTERM to the recorded shell pid (only if that pid is still a Mishu binary), SIGKILLs a leftover server group by its recorded pid, removes the scratch dir and the state file, and keeps the evidence. It prints the evidence path and file count. Run it after every attempt, including failed ones. Nothing is ever killed by name.

## Helpers

Every script in `scripts/` is executable and invoked above: `launch.sh`, `doctor.sh`, `drive.sh`, `evidence.sh`, `cleanup.sh`. `lib.sh` is sourced by the others. `windows.swift` is compiled by `drive.sh window`.
