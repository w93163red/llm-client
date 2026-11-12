# Plugin host verification map

This directory is the maintained source for verifying the Mishu plugin host. Read this index before driving, then use the matching feature file as the recipe.

## Baseline preconditions

- `bin/doctor.sh` exits 0.
- `RUN_DIR` is set from `bin/launch.sh`.
- Fixture plugin folders are the ones in `packages/plugin-host/test/fixtures/`. Do not edit them during a run.
- Never read the report of a run you did not start.

## Driving conventions

- Drive the host through the `inspect` command only. The helpers call `node packages/plugin-host/src/cli.ts` with absolute folder paths. Drive the plugin manager through the real server's HTTP routes only (`scripts/manager.ts`), never through `PluginManager` from a script.
- Treat every flag as literal. `--safe-mode`, `--caps <file>` and `--apply-timeout-ms <n>` change the host, not the report format.
- Read the report as JSON. The fields are `hostApi`, `safeMode`, `plugins[]`, `startOrder` and `slots`.
- A folder keeps its position in `plugins[]`, in the order you listed it.

## Proof and skip reporting

- Capture the command, the report, stderr and the exit code for every scenario.
- Quote literal codes, paths and messages from the report.
- Report an unreachable path with the command tried and the precondition that failed.
- Do not report a skipped feature as verified through another one.

## Features

- [Manifest validation outcomes](./manifest-validation.md) covers `not-bundle`, `invalid-manifest` with its path, grant caps, entry problems and duplicate names.
- [Load order with services](./load-order-services.md) covers provider-first start order and `missing-service`.
- [Slot contributions](./slot-contributions.md) covers display order, payloads and absent slots.
- [Trial rollback](./trial-rollback.md) covers a throwing, a hanging and a schema-invalid plugin, and the survivors.
- [Safe mode](./safe-mode.md) covers the essential-only boot and its contrast with a normal boot.
- [Host API gate](./host-api-gate.md) covers `host-too-old`, `host-api-unsupported` and a compatible plugin.
- [Plugin manager](./manager.md) covers enable and disable of a non-core plugin, the 409 for a provider with active dependents and the cascade, adding a local folder, uninstalling it with the folder kept, a plugin that fails at start and its retry, choices that survive a server restart, an unreadable `plugins.json`, and the loopback guard. It also covers safe mode in the server (the `--safe-mode` flag, `MISHU_SAFE_MODE=1` and the run-time switch, with `plugins.json` untouched), the crash-loop offer after three unclean boots, the confirmation before a retry while an earlier start still hangs, and the `GET /api/events` stream with its snapshot on every connection. It also covers what the page needs for Restart server (`server.restart`, `server.id`, `startCrashes`), the one-line safe-mode hint after a crash during start, and the `skill-review` topic of the stream.
