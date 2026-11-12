# Plugins page

The rail's Plugins button opens a page at `#/plugins`. It lists each plugin with its state (Running, Failed, Disabled), its version, what it provides and needs, and the error of a failed plugin. A switch turns a plugin off and on, Retry starts a failed one again, Uninstall forgets a local plugin (the folder is never deleted), and Add local folder takes a path. Turning off a provider that other plugins need first asks, and lists the plugins that will stop. The core plugin, `acp-runtime`, is marked Core and its switch is locked.

## Sub-features

- `open` opens the page from the rail and marks the button as the current page.
- `list` shows the rows, the Core tag and the services in light and dark.
- `toggle` turns a non-core plugin off, shows `Turned off by you.`, and turns it on again. The server state matches.
- `core-lock` leaves the Core plugin's switch disabled.
- `dependents-dialog` opens `Disable <name>?` with the plugins that will stop. Cancel changes nothing. Confirm disables the provider and leaves each dependent failed with `its provider <name> is disabled (user)`. Turning the provider on brings the dependents back.
- `add-local` adds a fixture folder by path, shows its path and version, and runs it. The form warns that the plugin runs with the user's access.
- `failed-start` shows `apply-failed settings file missing` for a plugin that throws at start, and Retry makes it Running after the file is fixed.
- `uninstall` asks, says the folder is not deleted, removes the row, and the folder is still on disk.
- `restart` keeps a disable and a local folder across a server restart.
- `live` shows a change made by another request on the page with no list request of its own. While the server is down the page shows `Mishu could not reach the server. Showing the last data.`, and when it is back the stream reconnects, the notice goes and a later change still arrives, with no page reload.
- `safe-mode` shows a banner `Safe mode. Only core plugins are running and your saved choices are unchanged.` with Restart normally, locks every switch (including one the user had turned off), and starts the plugins again on Restart normally. Started with `MISHU_SAFE_MODE=1` the page opens in it.
- `crash-loop` shows `Mishu stopped without closing 3 times in the last 5 minutes.` with Start in safe mode when `boots.json` holds three unclean boots. The offer changes nothing by itself.
- `restart-server` offers Restart server next to the warning of a row whose start never finished, and in the safe-mode banner. The button opens "Restart the server?", Cancel restarts nothing, confirming sends the current mode (safe mode stays on), and the page shows "Restarting the server" until a frame from a different server arrives (`data-server` on the page root changes), then the new state. A server that cannot be restarted from the page (`restart: manual`, a plain `npm run start`) gets no button and the sentence "Stop the server where it runs (Ctrl+C in its terminal) and start it again". After start crashes the banner says "The server stopped 3 times while it was starting, so the desktop app started it in safe mode."
- `hung-retry` warns on a failed row whose earlier start never finished, asks `Start <name> again?` before Retry or enable, says a second copy would run, and sends `confirmHung` only after Start anyway. Cancel starts nothing.

## How to get to it (user POV)

- Click the puzzle icon on the left rail. Mock run: `?mock=1#/plugins`.

## Driving it with drive.ts

Preconditions: a mock run for `plugins-page`; a real or built run for `real-plugins` and `real-plugins-restart`. The scenarios that start their own server (`real-plugins-restart`, `-live`, `-safe-mode`, `-hung`) need `apps/web/dist`.

- **plugins-page (mock).** Opens the page from the rail, checks the four rows, the Core tag, the locked core switch, a toggle round trip, the failed plugin from adding `/work/broken-demo` (the mock fails any path containing `broken`) and the uninstall confirm text. Screenshots `plugins-page/plugins-list-light.png`, `plugins-list-dark.png`, `failed-plugin.png`, `uninstall-confirm.png`.
- **real-plugins.** In the real server: toggles `agent-comms` off (its `/api/comms/teams` route is 404) and on, adds the `greeter` and `consumer` fixtures through the form, calls the disable route to see the real 409 with `["consumer"]`, then uses the switch: the dialog lists `consumer`, Cancel changes nothing, confirm disables greeter and fails consumer, the switch brings both back. It copies `needs-fix` into the run workspace, adds it, sees the error, copies `host.fixed.js` over `host.js`, clicks Retry and sees Running. Last it uninstalls all three and checks the fixture folders still exist. Screenshots `real-plugins/confirm-disable.png`, `after-cascade.png`, `failed-at-start.png`.
- **plugins-safe-mode (mock).** `?mock=1&crashLoop=1` shows the offer. With `terminal` turned off by the user first, Start in safe mode swaps the offer for the banner and locks every switch, Restart normally undoes it and `terminal` stays off; `&safeMode=1` opens in safe mode; a plugin added from `/work/hangs-demo` (opened with `&hangs=hangs-demo`, which makes the mock hang that folder name) shows the warning and the Retry dialog. Screenshots `crash-loop-offer.png`, `safe-mode-light.png`, `safe-mode-dark.png`, `hung-retry-confirm.png`.
- **plugins-restart (mock).** `&hangs=hangs-demo` and adding that folder: the row has Restart server, a plugin without a hung start has none, Cancel changes nothing, confirm changes the server id and clears the notice. `&safeMode=1&startCrashes=3` shows the reason and the dialog says it restarts in safe mode. `&safeMode=1&restart=manual` shows the explanation and no button. Screenshots `plugins-restart/restart-confirm.png`, `after-restart.png`, `restart-in-safe-mode.png`, `restart-by-hand.png`.
- **real-plugins-restart-server.** Its own server behind `scripts/shell-standin.ts`, which plays the shell for the page: one address in front of the real server (started with `MISHU_SHELL=1`), a `POST /__mishu/restart` that answers 202 and replaces the server, and a 503 for 8 s while none runs (longer than the browser's own reconnect delay, so its retry meets the 503 and the stream is closed for good), as the shell's proxy does. It adds `hangs-apply`, turns it off (the hung start stays), clicks Restart server, and checks the request carried normal mode, the page said Restarting without the stream-problem banner, reconnected by itself (no reload), showed another server id, the old process is gone, the plugin is off as the user left it and nothing started a second copy (`starts.log` has one line). Then it switches safe mode on at run time, restarts from the banner and sees the new server in safe mode, and Restart normally still works. The Go side (the real supervisor and proxy) is `verify-mishu-shell restart-api`.
- **real-plugins-manual.** A real server started by hand: `server.restart` is `manual`, a hung plugin's row and the safe-mode banner show the explanation and no button.
- **real-plugins-live.** Its own server. Counts resource entries for `/api/plugins` (zero: the page never lists), disables `terminal` through a request and waits for the row, stops the server (notice appears), restarts it (notice goes), changes `agent-comms` from outside and sees the row follow, and checks a `window` marker proves no reload.
- **real-plugins-safe-mode.** Two servers of its own: one with `MISHU_SAFE_MODE=1`, one whose data directory is seeded with three unclean `boots.json` records. Both are left through Restart normally.
- **real-plugins-hung.** Its own server and a scratch copy of `hangs-apply`. Add, wait the 5 s timeout, see `apply-timeout` and the warning, open the Retry dialog, Cancel, call the retry route directly for the 409 `hung-attempt`, then Start anyway and read two lines in `starts.log`.
- **real-plugins-restart.** Starts its own server on a free port and a data directory next to the run's workspace (the launched dev server cannot restart, because `npm run dev` stops everything when its server exits), serving `apps/web/dist`. It disables `skill-review`, adds `greeter`, stops and restarts the server, reloads the page, and checks the disable and the local plugin survived, with reason `Turned off by you.`. Screenshots `real-plugins-restart/before-restart.png`, `after-restart.png`.

## Gotchas

- The manager routes answer only to a loopback `Host` and `Origin`. Opening the app through a LAN address shows the page's error banner on every action.
- A plugin row is found by `data-plugin`. The switch is an `input[role=switch]` named `<name> enabled`.
- The page listens on `GET /api/events` and never polls. The scenarios wait with `becomes` and `holds` from `scripts/plugins.ts`, which return a boolean after a timeout, and check the result, so a missed update fails the named check instead of timing out the scenario.
- `real-plugins` adds three plugins and removes them again, so the run's data directory ends as it began.
- The repo fixtures `greeter` and `consumer` are added by path and must not be edited by a run.
