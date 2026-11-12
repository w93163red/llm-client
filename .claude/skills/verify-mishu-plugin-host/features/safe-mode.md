# Safe mode

With `--safe-mode` the host boots only essential plugins and marks every other plugin disabled, so a broken plugin cannot stop the app from opening.

## Sub-features

- `safe-essential` starts a plugin whose entry sets `essential: true`.
- `safe-disabled` marks every other plugin `disabled` with reason `safe-mode`, without running its `apply`.
- `safe-contrast` shows the same folders all `active` without the flag.

## The app server

The server has safe mode too, and `drive.sh manager-safe-mode` proves it through the real routes (details in `manager.md`). It starts with `MISHU_SAFE_MODE=1` or `--safe-mode`, or switches at run time with `POST /api/plugins/safe-mode` `{"on":true|false}`. Every non-core plugin is `disabled`, a plugin the user turned off keeps reason `user`, `plugins.json` is never rewritten, enable answers 409, and leaving starts only what safe mode held. After three boots that did not close cleanly inside five minutes, `GET /api/plugins` carries `crashLoop` so the page can offer it (`manager-crash-loop`).

## How to get to it (user POV)

- Run the inspect command with `--safe-mode`. The app server does the same when the user starts the app in safe mode.

## Driving it with the inspect command

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set.

- **Safe boot.** Run `bin/drive.sh safe-mode`. The first scenario `safe` runs `--safe-mode` on `core-shell`, `rail-search`, `greeter`. `safeMode` is `true`, `core-shell` is `active`, the other two are `disabled` with `reason` `safe-mode`, `startOrder` is `["core-shell"]`, and `slots` has only `shell.overlay`.
- **Contrast.** The second scenario `normal` runs the same folders without the flag. Every plugin is `active` and `safeMode` is `false`.
- **Proof.** Read `$RUN_DIR/safe-mode/safe/report.json`, `$RUN_DIR/safe-mode/normal/report.json` and both `assertions.txt`.

## Gotchas

- In the inspect command, `essential` comes from the entry's default export, not from the manifest.
- A disabled plugin has `reason`, not `error`.
- A non-essential plugin that a skipped provider would have served is disabled too. It does not fail with `missing-service`.
