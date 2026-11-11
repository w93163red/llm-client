# Supervisor

The shell starts `node apps/server/src/main.ts` on a free loopback port and shows the window only once `/api/agents` answers. If Node dies, the shell starts a new one on a new port and the window keeps working through the same proxy address. The server is in its own process group, so it and everything it spawned stop with the shell, even when the shell is killed hard.

## Sub-features

- `restart-new-port` after `kill -9` of Node, `shell-state.json` shows a new server pid and port, and the new port answers.
- `restart-proxy-stable` the proxy port and the cookie stay valid across the restart.
- `restart-group-empty` the dead server's process group has no members left.
- `orphan-exit` after `kill -9` of the shell the server exits by itself (fd 3 lifeline).
- `node-check` a Node older than 24 or missing is refused with a message (Go tests cover this path; no drive scenario).

## How to get to it (user POV)

- A user sees this only as the app surviving a crash of its server. The restart is also logged in `shell.log` as `server exited, restarting`.

## Driving it with the scripts

- `$S/drive.sh restart` reads the server pid from the state file, `kill -9`s it, and polls until the state file shows another pid and port.
- `$S/drive.sh orphan` (needs its own run, ends it) `kill -9`s the shell pid and waits for the server pid to vanish.

## Gotchas

- Restart takes about 0.5 s of back-off plus Node start time; the drive waits up to 15 s.
- Orphan exit relies on the server code reading fd 3 (`MISHU_PARENT_PIPE_FD`). If `apps/server/src/main.ts` loses that block the `orphan` scenario goes red.
- Go tests (`apps/shell/internal/supervisor`) cover the same behavior with a fake server; this skill covers the real Node.
