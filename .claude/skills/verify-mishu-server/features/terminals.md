# Terminals

A client opens a shell for a session over the API. The server owns the pty, starts it in the session's folder, keeps the last 2 MiB of its output with an absolute byte cursor, and serves it over a WebSocket that needs a short-lived single-use ticket. Agents that report a display terminal inside a tool call (`_meta.terminal_output`) show up as terminal chunks on the tool events.

## Sub-features

- `terminal-create` starts a shell in the session folder at the requested size and lists it.
- `terminal-io` echoes input sent over the socket, and `terminal-replay` replays the output to a client that connects later, or only the tail after the cursor it sends.
- `terminal-resize` applies a resize frame to the pty.
- `terminal-auth` refuses a missing, used or foreign ticket (401) and a non-loopback Host or Origin (403).
- `terminal-kill` kills the shell and what runs in it on `DELETE /api/terminals/:id`, on `DELETE /api/sessions/:id` and when the server stops (SIGTERM and SIGKILL).
- `terminal-tool-call` carries the display terminal of a tool call as `terminal` fields on `tool.update` events.

## How to get to it (user POV)

- `POST /api/sessions/:id/terminals` with `{"cols","rows"}`, `GET /api/sessions/:id/terminals`, `DELETE /api/terminals/:id`.
- `POST /api/terminals/:id/ticket`, then a WebSocket to `/api/terminals/:id/connect?ticket=...&cursor=N`.
- `DELETE /api/sessions/:id` for a session that is not running.
- A prompt containing `termout` makes the fake agent send a display terminal when the client advertised `_meta.terminal_output`.

## Driving it with curl helpers

Preconditions:

- `launch.sh` and `doctor.sh` passed (the doctor also spawns a pty to prove the native module works). `S` and `current.env` are loaded.
- The server listens on loopback. On `0.0.0.0` every terminal route answers 403.

The whole recipe is one command, `$S/terminals.sh`. It prints `PASS` or `FAIL` per check, writes `terminals-summary.txt` and one `ws-<name>.txt` per socket into the evidence directory, and exits 1 when a check failed. The steps it runs:

- **Create.** `POST /api/sessions/$SID/terminals '{"cols":90,"rows":20}'` returns 201 with `cwd` equal to the session folder, `cursor` 0 and a `pid` that `kill -0` finds.
- **Input and marker.** `terminal-ws.ts` opens the socket with a fresh ticket, sends `echo "MARK-$((20+22)) CWD=$PWD"` and waits for `MARK-42 CWD=<folder>`. The typed line holds `$((20+22))`, so only the shell's answer can contain `MARK-42`.
- **Replay.** A second socket with no cursor gets `synced.from` 0 and the marker without sending anything. A third socket that sends `&cursor=<endCursor>` gets `synced.from` equal to that cursor and no `MARK-42` in `ws-tail.txt`.
- **Resize.** A `{"type":"resize","cols":120,"rows":33}` frame, then `stty size` prints `33 120`, and the list shows 120 by 33.
- **Auth.** `curl` with the WebSocket upgrade headers gets 401 for a used ticket and for none, and 403 with `Origin: https://evil.example` or `Host: rebind.example`.
- **Kill.** A `sleep 4747` runs in the shell. `DELETE /api/terminals/$TID` returns 200, then the shell pid and the sleep are gone.
- **Session delete.** A terminal on another session: `DELETE /api/sessions/$BID` returns 200, the shell pid is gone, `$MISHU_VERIFY_DATA/sessions/$BID.json` is gone and the list no longer shows the session.
- **Tool call.** A session prompted with `termout` shows `tool.update` events with `terminal` ids, data and `exit.code` 0 in `sse-termout.txt`, and a `tool.end` whose `output` reads `TERMINAL-MARKER first` without ANSI codes.
- **Shutdown.** `kill -TERM` of the server's listener ends two shells. After a restart, `kill -KILL` of the listener ends a third (the kernel hangs up the pty when its owner dies).
- **Proof.** Keep `terminals-summary.txt`, every `ws-*.txt`, the numbered request and response files and `sse-termout.txt`.

## Gotchas

- The shell is `$MISHU_TERMINAL_SHELL`, else `$SHELL`, run as a login shell. The recipe only uses `echo`, `stty` and `sleep`, so any shell works.
- `$WORK` is resolved with `pwd -P`, because a shell reports the physical path in `$PWD`.
- `terminal-ws.ts` uses Node's global `WebSocket`, which cannot set `Host` or `Origin`, so the 403 checks use `curl`. It sends a `Cookie` header when `MISHU_VERIFY_COOKIE` is set, which verify-mishu-package uses to reach a terminal through the shell's front door.
- The script restarts the server twice. Sessions from earlier recipes show as `closed` afterwards.
- A terminal whose shell exited stays listed with its `exit` until it is deleted, and its output can still be replayed.
