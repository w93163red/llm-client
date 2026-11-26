# Open-network mode

With `MISHU_AUTH=none` and `MISHU_PUBLIC_URL`, Mishu has no sign-in and trusts whatever sits in front of it. Every request that carries the public address (or a loopback name) counts as the operator, so the folder list, the plugin manager, the skill sources and the terminals work from the LAN address. A server with no password and without that mode answers those routes only to a request from this machine.

## Sub-features

- `open-network-operator` answers 200 from the public address for `/api/folders`, `/api/plugins`, `/api/skill-review/sources`, `/api/events` and a terminal (create, ticket, socket).
- `open-network-guard` keeps a Host that is not the public URL, a foreign Origin and a terminal socket with a wrong Host at 403.
- `open-network-plugin-add` keeps `POST /api/plugins` (add a plugin from a folder) at 403 for a request that does not come from this machine, because it loads code from a path on the server.
- `open-network-closed` keeps a server without the mode closed: 0.0.0.0 with no password and no `MISHU_AUTH` exits 2, 0.0.0.0 with `MISHU_AUTH=none` and no public URL exits 2, and a loopback server with `MISHU_AUTH=none` and no public URL answers a request that carries `X-Forwarded-For` with 403.

## How to get to it (user POV)

- `MISHU_HOST=0.0.0.0 MISHU_AUTH=none MISHU_PUBLIC_URL=http://<LAN address>:<port> node apps/server/src/main.ts`, then open that URL from another device. `docs/headless.md` has the rest.

## Driving it with curl helpers

Preconditions:

- `launch.sh` is not needed. `open-network.sh` starts, drives and stops its own servers, under a scratch data dir and HOME (through `isolated_run`).
- The LAN part is off unless `MISHU_VERIFY_LAN=1` is set. It binds 0.0.0.0, so never set it without the user's say-so. Without it the script prints `SKIP` and runs only the refusals and the loopback server.

The whole recipe is `$S/open-network.sh`. It prints `PASS` or `FAIL` per check, writes `open-network-summary.txt`, the server logs, `events.txt`, `terminal-create.json` and `ws-lan.txt` into `<evidence>/<timestamp>-open-network/`, and exits 1 when a check failed.

- **Closed.** Two starts that must exit 2, then a loopback server with `MISHU_AUTH=none`: the folder list from this machine is 200, and `X-Forwarded-For` makes it, and the plugin list, 403.
- **Open.** From the LAN address: folder list, plugin list, skill sources and event stream are 200, a session and a terminal are created, and a marker typed over the terminal socket comes back.
- **Guard.** A wrong Host (folder list, plugin list, terminal create, terminal socket) and a foreign Origin are 403.
- **Plugin add.** `POST /api/plugins` with a folder is 403 from the LAN address.

## Gotchas

- `/healthz` belongs to the sign-in gate, so with no password the script waits on `/api/agents` instead.
- A Host spoof from the same machine stands in for the LAN in the unit tests (`apps/server/test/auth.test.ts`); only this script reaches the server from a real LAN address.
- `node $S/breaks-auth.ts open-network` runs the five hand-made breaks whose name says open-network (the break filter matches names). Each one must be RED.
