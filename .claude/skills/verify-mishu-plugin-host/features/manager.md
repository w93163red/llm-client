# Plugin manager

The plugin manager (`packages/plugin-host/src/manager.ts`, routes in `apps/server/src/server.ts`) lets a user turn plugins on and off, add a plugin from a local folder, retry one that failed and uninstall a local one. It saves only the user's choices, in `<dataDir>/plugins.json`: the names turned off and the folder paths of local plugins. Failures, safe mode and lost dependencies are worked out again on every start.

## Sub-features

- `manager-toggle` lists the built-in plugins, refuses to disable the essential `acp-runtime`, and disables and enables `skill-review`. While it is off its routes answer 404 and its settings slot is empty; after enable both are back.
- `manager-dependents` adds the `greeter` and `consumer` fixtures. `POST /api/plugins/greeter/disable` is 409 with `dependents: ["consumer"]` and changes nothing. With `{"cascade":true}` greeter is disabled and consumer is `failed` with `missing-service` and the message `needs service "greeter"; its provider greeter is disabled (user)`. Enable with a cascade brings both back.
- `manager-local` adds a fixture folder by path (201, `source: local`, the path and version). `plugins.json` keeps the path and no copy. A second add, a folder with no manifest and a built-in removal are refused. `DELETE` forgets the plugin and its tab, and the folder is still on disk.
- `manager-failing` copies the `needs-fix` fixture into scratch and adds it. It is `failed` with `apply-failed` and `settings file missing`. Retry before the fix fails again. After `host.fixed.js` replaces `host.js`, retry makes it `active` with its tab, which proves the entry was imported fresh.
- `manager-restart` disables `skill-review`, adds a local plugin, then restarts the server on the same data directory. Both choices are back. It then corrupts `plugins.json`: only the essential plugin runs, the others are `disabled` with reason `config-unreadable`, `configError` says `not valid JSON`, changes are 409, and the file is untouched.
- `manager-safe-mode` adds `greeter`, disables `skill-review`, then `POST /api/plugins/safe-mode {"on":true}`. Only `acp-runtime` runs, `skill-review` keeps reason `user`, the rest say `safe-mode`, the comms route is 404, enable is 409 `agent-comms stays disabled while Mishu runs in safe mode`, and `plugins.json` is byte for byte unchanged. `{"on":false}` starts everything safe mode held and leaves `skill-review` off. It then starts a second server on the same data directory with `MISHU_SAFE_MODE=1` and another with `--safe-mode`, and checks the same states and the same untouched file.
- `manager-crash-loop` kills the server with SIGKILL three times. After two kills `crashLoop` is absent. The start after the third has `crashLoop {count:3, windowSeconds:300}`, every plugin still runs (it only offers), and `boots.json` has four records with no end. Safe mode removes `crashLoop`. A clean stop and start shows no offer, and the clean boot has `endedAt`.
- `manager-hung` copies `hangs-apply` (its `host.js` appends a line to `starts.log` and never finishes) and adds it. After the 5 s apply timeout it is `failed` `apply-timeout` with `hungAttempts` 1 and one line in `starts.log`. Retry is 409 `hung-attempt` and starts nothing. Retry with `{"confirmHung":true}` starts a second copy: two lines, `hungAttempts` 2. Enable after a disable asks the same, and uninstall needs no confirmation. This scenario takes about 10 s.
- `manager-events` reads `GET /api/events`. The first frame is `event: plugins` with the whole list, a disable made by a request arrives as a new frame, a reconnect gets the change made while it was away in its first frame, and a restarted server's new stream shows the saved choices and keeps pushing.
- `manager-restart-info` reads what the page needs to offer Restart server. A server started by hand reports `server.restart` `manual`, the plugins frame on `/api/events` carries the same `server.id` as `GET /api/plugins`, a restarted server has another id, and `server.startCrashes` is absent. A second server started with `MISHU_SHELL=1 MISHU_START_CRASHES=3 MISHU_SAFE_MODE=1` reports `shell`, `safeMode` true and `startCrashes` 3, and leaving safe mode drops the reason.
- `manager-start-crash` starts the server on a data directory that cannot be created. It exits non-zero and its stderr names `--safe-mode` and `MISHU_SAFE_MODE=1`. With `--safe-mode` the hint is not printed. (`manager-crash-loop` also checks that the hint appears once, on the start after the third unclean boot, and not after a clean one.)
- `manager-skill-frames` reads the `skill-review` topic of `GET /api/events` on a server with its own HOME. The first frame has the default threshold and an empty log, a settings change, a skill file written into the library folder and an auto-update switch each arrive on the open stream without a read, turning the plugin off sends a `null` frame, turning it on sends the frame again, and a new connection starts with the current frame.
- `manager-guard` sends requests with a foreign `Host`, a foreign `Origin` and a LAN `Host` to the read, disable and delete routes, and a foreign `Host` to `/api/events`. Each is 403 and nothing changes. A loopback `Host` and an Origin equal to it are 200; a `localhost` Origin on a `127.0.0.1` Host is 403, because without a password the Origin must equal the Host (docs/headless.md).

## How to get to it (user POV)

- Click the puzzle icon on the left rail. The Plugins page lists each plugin with its state, services and error, and has the on and off switch, Retry, Uninstall and Add local folder. `verify-mishu-web` drives that page.
- The routes are `GET /api/plugins`, `POST /api/plugins/:name/{enable,disable,retry}` with an optional `{"cascade":true}`, `POST /api/plugins` with `{"path":"/abs/folder"}`, `DELETE /api/plugins/:name[?cascade=1]`, `POST /api/plugins/safe-mode` with `{"on":true}` and the stream `GET /api/events` (topics `plugins` and `skill-review`). The plugins frame carries `server {id, restart, startCrashes?}`. Restart server itself is a route of the desktop shell, `POST /__mishu/restart`, proved by `verify-mishu-shell`. Enable and retry also take `{"confirmHung":true}`.

## Driving it with the inspect command

This feature is driven through the real server, not the inspect command.

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set from `bin/launch.sh`.
- Port picking is automatic. Nothing else is needed: the helper starts and stops its own servers.

- **Run.** `bin/drive.sh manager-toggle` (or `manager-dependents`, `manager-local`, `manager-failing`, `manager-restart`, `manager-guard`, `manager-safe-mode`, `manager-crash-loop`, `manager-hung`, `manager-events`, `manager-restart-info`, `manager-start-crash`, `manager-skill-frames`, or `all`). Each prints `PASS` or `FAIL` per assertion.
- **Evidence.** `$RUN_DIR/manager-<feature>/` holds `assertions.txt`, `server.log`, and for every call `NN-METHOD-path.request.txt`, `.response.json` and `.status.txt`.
- **Break.** `node scripts/breaks.ts` proves each feature fails when the code it guards is broken.

## Gotchas

- The `greeter` and `consumer` fixtures are added by absolute path from the repo and never copied or edited. `needs-fix` and `hangs-apply` are copied into scratch, because a run edits one and `hangs-apply` writes `starts.log` beside its entry.
- `manager-crash-loop` crashes its server on purpose with SIGKILL, so its `boots.json` ends with unclean records; only that scenario's data directory is affected.
- `manager-restart` kills its server with SIGTERM and starts a new one on the same data directory and a new port. A server that holds the data-dir lock refuses a second one, so a leftover server fails the next start with exit 3.
- A local plugin's entry is imported with `?v=<mtime>.<count>`, so retry sees a changed entry file. Files the entry imports stay cached until the server restarts.
- The routes answer only to a loopback `Host` and `Origin`. A request through a LAN address is 403 by design.
- Another worktree's server may be running. Only pids in `$RUN_DIR/manager-server-*.pid` belong to this run.
