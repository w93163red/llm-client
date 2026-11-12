# Plugin manager

The plugin manager (`packages/plugin-host/src/manager.ts`, routes in `apps/server/src/server.ts`) lets a user turn plugins on and off, add a plugin from a local folder, retry one that failed and uninstall a local one. It saves only the user's choices, in `<dataDir>/plugins.json`: the names turned off and the folder paths of local plugins. Failures, safe mode and lost dependencies are worked out again on every start.

## Sub-features

- `manager-toggle` lists the built-in plugins, refuses to disable the essential `acp-runtime`, and disables and enables `skill-review`. While it is off its routes answer 404 and its settings slot is empty; after enable both are back.
- `manager-dependents` adds the `greeter` and `consumer` fixtures. `POST /api/plugins/greeter/disable` is 409 with `dependents: ["consumer"]` and changes nothing. With `{"cascade":true}` greeter is disabled and consumer is `failed` with `missing-service` and the message `needs service "greeter"; its provider greeter is disabled (user)`. Enable with a cascade brings both back.
- `manager-local` adds a fixture folder by path (201, `source: local`, the path and version). `plugins.json` keeps the path and no copy. A second add, a folder with no manifest and a built-in removal are refused. `DELETE` forgets the plugin and its tab, and the folder is still on disk.
- `manager-failing` copies the `needs-fix` fixture into scratch and adds it. It is `failed` with `apply-failed` and `settings file missing`. Retry before the fix fails again. After `host.fixed.js` replaces `host.js`, retry makes it `active` with its tab, which proves the entry was imported fresh.
- `manager-restart` disables `skill-review`, adds a local plugin, then restarts the server on the same data directory. Both choices are back. It then corrupts `plugins.json`: only the essential plugin runs, the others are `disabled` with reason `config-unreadable`, `configError` says `not valid JSON`, changes are 409, and the file is untouched.
- `manager-guard` sends requests with a foreign `Host`, a foreign `Origin` and a LAN `Host` to the read, disable and delete routes. Each is 403 and nothing changes. A loopback `Host` and a `localhost` Origin are 200.

## How to get to it (user POV)

- Click the puzzle icon on the left rail. The Plugins page lists each plugin with its state, services and error, and has the on and off switch, Retry, Uninstall and Add local folder. `verify-mishu-web` drives that page.
- The routes are `GET /api/plugins`, `POST /api/plugins/:name/{enable,disable,retry}` with an optional `{"cascade":true}`, `POST /api/plugins` with `{"path":"/abs/folder"}` and `DELETE /api/plugins/:name[?cascade=1]`.

## Driving it with the inspect command

This feature is driven through the real server, not the inspect command.

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set from `bin/launch.sh`.
- Port picking is automatic. Nothing else is needed: the helper starts and stops its own servers.

- **Run.** `bin/drive.sh manager-toggle` (or `manager-dependents`, `manager-local`, `manager-failing`, `manager-restart`, `manager-guard`, or `all`). Each prints `PASS` or `FAIL` per assertion.
- **Evidence.** `$RUN_DIR/manager-<feature>/` holds `assertions.txt`, `server.log`, and for every call `NN-METHOD-path.request.txt`, `.response.json` and `.status.txt`.
- **Break.** `node scripts/breaks.ts` proves each feature fails when the code it guards is broken.

## Gotchas

- The `greeter` and `consumer` fixtures are added by absolute path from the repo and never copied or edited. Only `needs-fix` is copied, into scratch.
- `manager-restart` kills its server with SIGTERM and starts a new one on the same data directory and a new port. A server that holds the data-dir lock refuses a second one, so a leftover server fails the next start with exit 3.
- A local plugin's entry is imported with `?v=<mtime>.<count>`, so retry sees a changed entry file. Files the entry imports stay cached until the server restarts.
- The routes answer only to a loopback `Host` and `Origin`. A request through a LAN address is 403 by design.
- Another worktree's server may be running. Only pids in `$RUN_DIR/manager-server-*.pid` belong to this run.
