# Plugin UI

A built-in plugin ships its own screens in `plugins/<name>/src/client/index.tsx`, and the web app loads them through one generic loader. The server's slots decide what exists: a `rail.entry` is a page, a `panel.tab` is a tab in the side panel, a `settings.section` is a page in Settings. The contribution id is the name of the view the client module exports. No plugin has its own client yet, so the scenarios build a demo client into the web bundle for the length of the build and add the server half as a local plugin.

## Sub-features

- `rail-entry` shows the entries after the separator, with the badge the server sent (count, dot or dim), and opens the plugin page behind the address `#/page/<plugin>/<id>`.
- `lazy-chunk` fetches a plugin's chunk when a view mounts, not when the entry is listed.
- `host-api` gives the view the app's own API (`/api` paths only), its base components and the session link.
- `isolation` shows a failing view as "The <plugin> view failed to load" with the cause and Try again, and leaves the rail and the rest of the app working.
- `chat-return` brings the rail Chat button back to the session that was open before a plugin page, and to the new-session draft when that was the last chat view.
- `panel-tab` mounts a plugin tab in the side panel with the session id.
- `settings-page` mounts a plugin page in the Settings dialog.
- `disable` removes the entries and unmounts the views when the plugin is turned off (state arrives over the `plugins` stream), falls back to Chat, and `enable` brings them back, including the page the address still names.
- `headless` serves the plugin chunk behind the password, closed without a session.

## How to get to it (user POV)

- Turn a plugin that ships a client on in Plugins. Its entry appears in the rail beside Terminal. Click it.
- Open a session and pick the plugin's tab in the side panel.
- Open Settings and pick the plugin's page.

## Driving it with drive.ts

Preconditions: a real or built run (`MISHU_VERIFY_MODE=real`), because the scenarios start their own server on a free port.

- **Run.** `node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-plugin-ui real-plugin-ui-headless`. Each scenario builds the web app into `$RUN/<name>-dist` with `plugins/verify-ui-demo/src/client/` copied in from `fixtures/plugin-ui/client/` for the build only (the folder is removed in `finally`), then serves it with `MISHU_WEB_DIR`. It copies `fixtures/plugin-ui/server/` to `$RUN/<name>-plugin/verify-ui-demo` and adds it on the Plugins page (`real-plugin-ui`) or through `POST /api/plugins` (`real-plugin-ui-headless`).
- **Entry.** `[data-testid="rail-verify-ui-demo-demo"]` with `[data-testid="rail-badge"]` reading `3`. Click it. `[data-testid="plugin-page"] [data-testid="vud-page"]` mounts and `vud-agents` reads `N agents` (a call through the host to `/api/agents`).
- **Failure.** `[data-testid="rail-verify-ui-demo-broken"]` shows `[data-testid="plugin-view-error"]`.
- **Disable.** `POST /api/plugins/verify-ui-demo/disable` with the page open: the entry and the page go, the view cleanup ran (`window.__vud.unmounts`), the app shows the chat or the welcome screen. `enable` brings the entry and the page back.
- **Chat return.** With a session open, click the plugin entry, then `[data-testid="rail-chat"]`. The address is the session's again and `[data-testid="session-title"]` shows it.
- **Tab and settings.** `[data-testid="panel-tab-tab"]` shows `vud-tab`; `a[href="#/settings/demo"]` shows `vud-settings`.
- **Headless.** `real-plugin-ui-headless` starts the server with `MISHU_HASHED_PASSWORD`: `GET /assets/<chunk>` is not 200 without a cookie, the browser signs in, the chunk loads on the first click and arrives as JavaScript, and after Sign out it is closed again.
- **Proof.** `real-plugin-ui/rail-entry.png`, `plugin-page.png`, `failing-view.png`, `plugin-disabled.png`, `panel-tab.png`, `rail-chat-return.png`, `settings-page.png`, and `real-plugin-ui-headless/plugin-page-behind-password.png`.
- **Breaks.** `node .claude/skills/verify-mishu-web/scripts/breaks-plugin-ui.ts` (needs no run directory) breaks the loader one line at a time and runs the unit tests that guard it.

## Gotchas

- `import.meta.glob` runs at build time, so a plugin folder added after `bun run --cwd apps/web build` has no client until the next build.
- A plugin client may call `/api/...` only. The host refuses any other path.
- The demo client folder exists under `plugins/` only during the build step. If a drive is killed in the middle of it, delete `plugins/verify-ui-demo` by hand.
- The `plugins` stream sends one frame per change, and every slot list is read again for each frame, so a page that was open shows the new state without a reload.
