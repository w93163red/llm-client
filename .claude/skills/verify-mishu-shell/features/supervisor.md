# Supervisor

The shell starts `node apps/server/src/main.ts` on a free loopback port and shows the window only once `/api/agents` answers. If Node dies, the shell starts a new one on a new port and the window keeps working through the same proxy address. The server is in its own process group, so it and everything it spawned stop with the shell, even when the shell is killed hard.

## Sub-features

- `restart-new-port` after `kill -9` of Node, `shell-state.json` shows a new server pid and port, and the new port answers.
- `restart-proxy-stable` the proxy port and the cookie stay valid across the restart.
- `restart-group-empty` the dead server's process group has no members left.
- `orphan-exit` after `kill -9` of the shell the server exits by itself (fd 3 lifeline).
- `lock-wait` a server that exits with code 3 (data dir held by an older server) is not a crash: the shell logs `waiting for the previous server to release the data dir` once, retries with a 0.5 s to 5 s backoff, adds no `server exited, restarting` line and no restart count, and serves as soon as the dir is free.
- `lock-give-up` after 60 s of refusals the shell stops retrying, prints the reason on stderr and exits 1 (headless), or shows a "Mishu could not start" dialog (window mode).
- `node-check` a Node older than 24 or missing is refused with a message (Go tests cover this path; no drive scenario).

## How to get to it (user POV)

- A user sees this only as the app surviving a crash of its server. The restart is also logged in `shell.log` as `server exited, restarting`.
- Opening Mishu a second time right after the first was killed shows the "Starting Mishu..." page until the old server has closed.

## Driving it with the scripts

- `$S/drive.sh restart` reads the server pid from the state file, `kill -9`s it, and polls until the state file shows another pid and port.
- `$S/drive.sh orphan` (needs its own run, ends it) `kill -9`s the shell pid and waits for the server pid to vanish.

- The `lock-wait` proof runs on the real binary and server in `.claude/skills/verify-mishu-formal-shell/scripts/repro-data-dir.sh`: it kills shell A mid-start, starts shell B, and counts the two log lines in B's `shell.log`.
- `lock-give-up`: hold the data dir with `acquireDataDirLock` from `apps/server/src/data-dir-lock.ts` in a helper Node process, start the shell on that dir headless, and wait about 65 s. Expect exit code 1 and `mishu: the server cannot start`. The window-mode dialog is checked by `$S/drive.sh dialog` (see window.md).

## Gotchas

- Restart takes about 0.5 s of back-off plus Node start time; the drive waits up to 15 s.
- Orphan exit relies on the server code reading fd 3 (`MISHU_PARENT_PIPE_FD`). If `apps/server/src/main.ts` loses that block the `orphan` scenario goes red.
- The wait is `LockRetryMin` 0.5 s doubling to `LockRetryMax` 5 s, and `LockWaitLimit` 60 s counts from the first refusal of an unbroken run. A crash or a ready server resets it.
- Go tests (`apps/shell/internal/supervisor`) cover the same behavior with a fake server; this skill covers the real Node.
