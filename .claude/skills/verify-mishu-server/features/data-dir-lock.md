# Data-dir lock

Two Mishu servers never run on one data dir. The server takes `<data dir>/server.lock` before it opens the session store, a second server on the same dir exits with code 3 and says why, and the lock goes away with the server however it dies.

## Sub-features

- `lock-refuses-second` makes a second standalone server on the same data dir exit 3 with `another Mishu server is already using <dir>`, while the first keeps answering.
- `lock-follows-the-process` lets a new server start on the dir once the first has been stopped, and once it has been killed with SIGKILL.

## How to get to it (user POV)

- Starting `npm run start`, `npm run dev` or `npm run dev:server` twice on one `MISHU_DATA_DIR`.
- Starting a Mishu shell while a server of a killed shell is still starting.

## Driving it with curl helpers

Preconditions:

- `launch.sh` and `doctor.sh` passed.

- **Refused.** Run `(cd "$(git rev-parse --show-toplevel)" && MISHU_DATA_DIR="$MISHU_VERIFY_DATA" MISHU_PORT=0 MISHU_DEV_FAKE_AGENT=1 node apps/server/src/main.ts >"$MISHU_VERIFY_EVID/second-server.log" 2>&1; echo "exit $?")`. It prints `exit 3`, and `second-server.log` contains `another Mishu server is already using` followed by `$MISHU_VERIFY_DATA`. Then `$S/call.sh GET /api/agents` still answers 200: the first server was not disturbed.
- **Freed by a stop.** Run `$S/restart.sh`. The new server comes up on the same data dir, which proves the stopped server's lock is gone.
- **Freed by SIGKILL.** Run `kill -9 "$(lsof -ti tcp:$MISHU_VERIFY_PORT -sTCP:LISTEN)"`, which is the node server (`$MISHU_VERIFY_PID` is the npm wrapper, and killing only it leaves the node server running and holding the lock), then run the refused command above again with `MISHU_PORT=0`: it must now start (the log says `Mishu server listening`) instead of exiting 3. Stop it with Ctrl-C or `kill`, then `$S/cleanup.sh`, and relaunch before the next feature.

## Gotchas

- The lock file is a SQLite database named `server.lock`. Do not open it with another tool while a server runs: any open handle that reads it can make a server start fail with the refusal.
- `server.log` carries one `ExperimentalWarning` line per start from `node:sqlite`.
- The shell's own lock is the separate file `shell.lock`.
