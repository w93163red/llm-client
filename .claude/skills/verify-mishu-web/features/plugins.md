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

## How to get to it (user POV)

- Click the puzzle icon on the left rail. Mock run: `?mock=1#/plugins`.

## Driving it with drive.ts

Preconditions: a mock run for `plugins-page`; a real or built run for `real-plugins` and `real-plugins-restart`. `real-plugins-restart` needs `apps/web/dist`.

- **plugins-page (mock).** Opens the page from the rail, checks the three rows, the Core tag, the locked core switch, a toggle round trip, the failed plugin from adding `/work/broken-demo` (the mock fails any path containing `broken`) and the uninstall confirm text. Screenshots `plugins-page/plugins-list-light.png`, `plugins-list-dark.png`, `failed-plugin.png`, `uninstall-confirm.png`.
- **real-plugins.** In the real server: toggles `agent-comms` off (its `/api/comms/teams` route is 404) and on, adds the `greeter` and `consumer` fixtures through the form, calls the disable route to see the real 409 with `["consumer"]`, then uses the switch: the dialog lists `consumer`, Cancel changes nothing, confirm disables greeter and fails consumer, the switch brings both back. It copies `needs-fix` into the run workspace, adds it, sees the error, copies `host.fixed.js` over `host.js`, clicks Retry and sees Running. Last it uninstalls all three and checks the fixture folders still exist. Screenshots `real-plugins/confirm-disable.png`, `after-cascade.png`, `failed-at-start.png`.
- **real-plugins-restart.** Starts its own server on a free port and a data directory next to the run's workspace (the launched dev server cannot restart, because `npm run dev` stops everything when its server exits), serving `apps/web/dist`. It disables `skill-review`, adds `greeter`, stops and restarts the server, reloads the page, and checks the disable and the local plugin survived, with reason `Turned off by you.`. Screenshots `real-plugins-restart/before-restart.png`, `after-restart.png`.

## Gotchas

- The manager routes answer only to a loopback `Host` and `Origin`. Opening the app through a LAN address shows the page's error banner on every action.
- A plugin row is found by `data-plugin`. The switch is an `input[role=switch]` named `<name> enabled`.
- The page polls every 2 seconds, so scenarios wait for `data-state` instead of reading once.
- `real-plugins` adds three plugins and removes them again, so the run's data directory ends as it began.
- The repo fixtures `greeter` and `consumer` are added by path and must not be edited by a run.
