# Bundle

A recipient opens Mishu.app from the DMG and it runs with nothing else installed: the app starts its own Node, serves its own web UI, and keeps every file it writes under the user's Library.

## Sub-features

- `bundled-node` the server process is `Contents/Resources/runtime/node/bin/node` running `Contents/Resources/server/main.mjs`.
- `web-ui` the front door serves the web build from `Contents/Resources/web`.
- `data-dir` the data dir is `~/Library/Application Support/app.mishu.shell`, the bun cache `~/Library/Caches/app.mishu.shell/bun`, and nothing is created at `~/.mishu`.
- `relocatable` the same app works after it is moved to another path, with a space in it.
- `no-repo-path` no file in the bundle contains the path of the checkout it was built from.
- `pi-agent` the server folder holds `pi-agent.mjs` and the Pi SDK, installed at the pinned version, and the bundled agent answers `initialize` and a Pi turn with no other install.

## How to get to it (user POV)

- Drag Mishu.app out of the DMG, open it. The window shows the welcome screen. Move it to another folder and open it again.

## Driving it with the scripts

- `$S/drive.sh serve`, `data`, `repo-paths` and `relocate` after `launch.sh`.
- `$S/package.sh break relocate|datadir|repo-path` shows the `relocate`, `data` and `repo-paths` scenarios go red when the build writes absolute paths into shell.json, the data dir is elsewhere, or a repo path is in the bundle.

- `node $S/pi-bundle.ts <evidence-dir>` builds the server folder with the same function as `bun run package` (`buildServer`), then runs `pi-agent.mjs` from it. It needs the network for the bun install of the Pi SDK, uses a scratch bun cache, and does a real turn when `MISHU_PI_CONFIG_FROM` (default `~/.pi/agent`) holds a `models.json` and a `settings.json`; otherwise it checks the login message. It does not build the DMG; `package.sh all` still must run for the signed Mach-O files of the Pi SDK.

## Gotchas

- The scratch HOME means the real HOME never gets a `Mishu` folder from this run.
- The server log line `data in <dir>` is the app's own statement of its data dir; the check compares it to the expected path.
- The dev app from `bun run build:shell` is a different bundle: its `shell.json` has absolute repo paths, no `packaged` flag, and its data dir stays `~/.mishu`.
