---
name: verify-mishu-plugin-host
description: Drive and prove Mishu's plugin host (packages/plugin-host) through its inspect command, and the plugin manager (enable, disable, retry, add a local folder, uninstall, dependents, saved choices) through the real server's /api/plugins routes. Use after any change to the manifest parser, load order, slots, trial rollback, safe mode, host API gate, packages/plugin-host/src/manager.ts or folder.ts, the plugin routes in apps/server, or when a plugin author asks why a plugin folder fails to load.
---

# Verify the Mishu plugin host

The plugin host is a library with no UI. Its users are a plugin author and the app server. The drive surface for the host is the `inspect` command in `packages/plugin-host`. The drive surface for the plugin manager is the real server's `/api/plugins` routes, with a throwaway data directory (`scripts/manager.ts`); read `features/manager.md` for it. It parses plugin folders, boots a `PluginHost` with the ones that load, and prints a JSON report of per-plugin state, failure codes, start order and slot contributions.

Read `features/README.md` before driving. Each feature file is a recipe. A proof that skips a feature the map lists is incomplete.

## The command

```
npm -w @mishu/plugin-host run inspect -- [--safe-mode] [--caps grants.json] [--apply-timeout-ms N] <plugin-dir>...
```

- Relative directories resolve against the directory npm was invoked from (`INIT_CWD`). The helpers pass absolute paths.
- Exit code 0 means a report was printed, even when plugins failed. Exit code 2 means a usage error.
- `--caps` is the profile's grant caps as JSON. Without it the caps are empty, so any plugin that asks for a grant is `invalid-manifest`.
- A folder's host entry is `exports["."]`. Its default export is `{ essential?: true, apply(ctx) }`. Services and `minHostApi` come from the manifest (`mishu.builtin.provides`, `mishu.builtin.inject`, `mishu.minHostApi`). This folder convention belongs to the inspect command only, not to a product loader.
- The command imports and runs the entry of every folder you give it. Run it only on folders you trust.

Report fields:

- `plugins[]` has `dir`, `name`, `state`, and `error {code, message, path?}` or `reason`. `state` is `active`, `failed`, `disabled`, `rejected` (the folder never reached the host) or `no-host-entry`.
- `startOrder` lists plugin names in the order the host called their `apply`.
- `slots` maps each slot that has entries to its contributions in display order.

Error codes. The host raises `host-too-old`, `host-api-unsupported`, `missing-service`, `apply-failed` and `apply-timeout`. The inspect command adds `not-bundle`, `invalid-manifest`, `entry-unloadable`, `entry-invalid` and `duplicate-name` for folders that never reached the host.

## Isolation

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `VerifyServer` seeds the settings, sets the environment and checks `/api/skill-review/settings` when the server answers; it throws if anything points outside the scratch folder. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## Launch

There is no server. Launch checks dependencies and opens a run directory for evidence.

```
RUN_DIR="$(.claude/skills/verify-mishu-plugin-host/bin/launch.sh)"; export RUN_DIR
```

Run from the repo root or the worktree. It runs `npm ci` only when `node_modules` lacks cordis. It prints the run directory, `<evidence root>/<UTC timestamp>/`, and writes `meta.json` (git SHA, node, cordis) and a scratch pointer there. The default evidence root is `<main checkout>/.work/verify-evidence/plugin-host`. Override it with `MISHU_VERIFY_EVIDENCE_ROOT`.

Runs are isolated: each `launch.sh` creates its own directory and scratch folder, and no command binds a port or keeps a process alive.

## Doctor

```
.claude/skills/verify-mishu-plugin-host/bin/doctor.sh
```

Read-only. It checks jq, node 24 or newer, the CLI file, cordis 4.1.0, the `@mishu/protocol` workspace link, the fixtures, and a smoke boot of the `greeter` fixture. Exit 0 means the instance is worth driving. Run it first, and again whenever a drive result looks wrong.

## Drive

```
.claude/skills/verify-mishu-plugin-host/bin/drive.sh <feature>   # or: all
```

Features: `manifest-validation`, `load-order-services`, `slot-contributions`, `trial-rollback`, `safe-mode`, `host-api-gate`, and the manager features `manager-toggle`, `manager-dependents`, `manager-local`, `manager-failing`, `manager-restart`, `manager-guard`, `manager-safe-mode`, `manager-crash-loop`, `manager-hung`, `manager-events`, `manager-restart-info`, `manager-start-crash`, `manager-skill-frames`. The thirteen manager features run `scripts/manager.ts`: it starts `apps/server/src/main.ts` with the fake agent on a free port and a fresh data directory under the scratch folder, calls the routes with `fetch`, restarts the server where the feature needs it, and stops every server it started. The other features run against fixture folders in `packages/plugin-host/test/fixtures/` (shared with the vitest suite) and asserts on the real JSON report with jq. It prints `PASS` or `FAIL` per assertion and exits 1 if any failed. To drive by hand, copy the command line from `<RUN_DIR>/<feature>/<scenario>/command.txt`.

To verify your own plugin folder, run the command on it and read the report against the feature files.

## Evidence

```
.claude/skills/verify-mishu-plugin-host/bin/evidence.sh
```

`drive.sh` writes, per scenario under `$RUN_DIR/<feature>/<scenario>/`: `command.txt`, `report.json` (the real stdout), `stderr.txt`, `exit-code.txt` and `assertions.txt`. `evidence.sh` adds `SUMMARY.md` (pass and fail counts) and `checksums.txt` to the run directory, and exits 1 if any assertion failed.

Proof standards:

- Drive the real command line, not `inspectPlugins` or `PluginHost` from a script. The report is the observation.
- Assert on the literal values in the report (codes, paths, messages, order), not on "no error".
- A rollback proof checks the slot table as well as the state. A plugin can be `failed` while its entries still show.
- A safe-mode proof also boots the same folders without the flag, so the difference is the evidence.
- Report a feature that was not driven as not driven. Do not substitute another feature.
- Fixture folders carry real code the host runs. Do not point a drive at a folder you did not read.

## Break each manager check once

```
RUN_DIR=$(bin/launch.sh) node .claude/skills/verify-mishu-plugin-host/scripts/breaks.ts [word...]
```

It applies one hand break at a time to the real server, host or manager source, runs the manager feature that guards it, restores the file in `finally` and prints `RED` (the feature failed), `GREEN` (missed) or `MISSING`. It holds `.scratch/breaks.lock` (the lock the web and formal break scripts use too, so no two of them can swap `host.ts` at once), refuses to start on a dirty diff of the files it breaks, restores on SIGINT and SIGTERM, and checks the diff again at the end. Expect every break caught. Then run `git status`.

## Cleanup

```
.claude/skills/verify-mishu-plugin-host/bin/cleanup.sh
```

Removes the scratch directory `launch.sh` created, after checking its name, and stops any server a manager feature left running (it reads `$RUN_DIR/manager-server-<pid>.pid` and checks the command line before it kills). It never touches `$RUN_DIR`, so evidence survives. Run it after a failed drive too. After cleanup, confirm `$RUN_DIR/SUMMARY.md` still exists.

## Helpers

- `bin/launch.sh`, `bin/doctor.sh`, `bin/drive.sh`, `bin/evidence.sh`, `bin/cleanup.sh` are executable and shown above.
- `bin/common.sh` is sourced by the others. Do not run it.
- `scripts/manager.ts` runs the manager features; `scripts/breaks.ts` breaks each one. Both are TypeScript under `scripts/`, so the repo typecheck and lint cover them. They share `scripts/verify/server.ts` (`VerifyServer`: spawn, wait, SIGTERM stop, SIGKILL crash) and `scripts/verify/breaks.ts` (`runBreaks`: lock, dirty-diff guard, restore) with the web and formal skills.
- Fixtures: `packages/plugin-host/test/fixtures/plugins/<name>/` (host.js and package.json each; `needs-fix` also has `host.fixed.js`, which a feature copies over `host.js` in a scratch copy, and `hangs-apply` logs each start to `starts.log`) plus the older manifest fixtures `ok`, `bad-export`, `malformed-json`, `no-key`, `no-package-json`. Add a new scenario as a fixture folder, a `drive.sh` function and a feature file entry together.
- The same fixtures back `packages/plugin-host/test/inspect.test.ts`. Run `npm test` after changing one.
