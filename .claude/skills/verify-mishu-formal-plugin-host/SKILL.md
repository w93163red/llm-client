---
name: verify-mishu-formal-plugin-host
description: Property-check Mishu's plugin host (packages/plugin-host) over every generated plugin set and every grant set, with fast-check against the real PluginHost and parsePluginManifest. Use after any change to host.ts, slots.ts, host-api.ts, grants.ts or manifest.ts, to start order, missing-service, trial rollback, timeouts, safe mode, the provide/use gate or grant caps, or when a plugin-host property fails and you must tell a real bug from a harness error.
---

# Formal check of the Mishu plugin host

The plugin host promises a plugin author and the app server that one plugin's failure stays its own. The unit tests in `packages/plugin-host/test` check the cases someone wrote. This check generates plugin sets (up to 5 plugins, 3 services, random `provides`/`inject`, random apply scripts that provide, use, contribute, set up effects, yield a microtask, throw or hang) and asserts the promises below on every one, against the real `PluginHost`.

The companion skill `verify-mishu-plugin-host` drives the `inspect` command by hand. This skill is the exhaustive-by-generation check.

## Run it

```
npm run verify:formal:plugin-host
```

- About 50 s. 400 plugin sets per boot property and 8000 grant pairs per grant property.
- `MISHU_FORMAL_RUNS=1500 npm run verify:formal:plugin-host` searches harder (about 3 min). Use it after a change to `#nextToStart`, `#start`, `#fail` or `dispose`.
- One property: `npx vitest run --config packages/plugin-host/test/formal/vitest.config.ts -t 'rollback:'`.
- Expected: `11 passed`, no expected fail. `shutdown:`, `effects:`, `containment:` and `exactness:` pin their old counterexample as the first fast-check example.

## What each property says

Boot properties (`packages/plugin-host/test/formal/boot.formal.ts`), checked after `boot()`, again after every hung apply is let go (`settled`), and after `dispose()`:

| Test | Promise | Harm when broken |
|---|---|---|
| `order:` | An active plugin's apply started after an active plugin provided each service it injects, and every `use` returned an active plugin's value. | A plugin runs on a service that is not there or belongs to a dead plugin. |
| `containment:` | `missing-service` fails a plugin only when no active plugin provides what it injects, however many plugins declare a service. Covers cycles and missing providers. | A healthy plugin fails because of start order. |
| `blame:` | Each end state has its own cause: `disabled` exactly for non-essential plugins in safe mode (and their apply never ran), `host-too-old`/`host-api-unsupported` exactly for a `minHostApi` other than 1.0, `apply-failed` only after a throw, `apply-timeout` only after a hang, `active` only after apply returned. Nothing stays `installed` or `starting`. | Safe mode loads a plugin it should not, or a plugin is blamed for another's fault. |
| `rollback:` | A plugin that is not active has no slot entry and `host.service` returns none of its values. | The UI shows a failed plugin's panels, or a consumer gets a dead service. |
| `isolation:` | Every active plugin keeps all its slot entries, services and live effects, at boot and after hung applies return. No status changes after boot. | One plugin's rollback removes another plugin's work. |
| `teardown:` | After `dispose()` returns, no slot entry, service or effect of an active plugin remains. | Shutdown leaks timers and watchers. |
| `gate:` | The host refuses `provide` of a service not in `provides`, `use` of a service not in `inject`, and every call from a plugin after it failed. | A plugin reaches services it never declared, or a dead plugin keeps acting. |
| `shutdown:` | `dispose()` returns, whatever a plugin's apply does. | Server `close()` hangs. |
| `effects:` | A plugin that is not active has no live effect, at boot, after settling and after dispose. | A timed-out plugin's timers and watchers keep running. |

Grant properties (`grants.formal.ts`), over random `Grants` and caps:

| Test | Promise |
|---|---|
| `soundness:` | `parsePluginManifest` never accepts a grant that no cap allows. A breach here grants a plugin more than the profile allows. |
| `exactness:` | It accepts every grant some cap allows, and the `invalid-manifest` path names the first grant no cap allows. |

## Findings fixed

The first run found four defects, all fixed in the fix-plugin-host-findings workstream (`docs/decisions.md`, D-FX1 to D-FX5). Each fix has a unit test in `packages/plugin-host/test` and a break in `breaks.ts` that turns its property red.

- **F1.** `dispose()` hung when a timed-out plugin injected an active plugin's service. The host no longer passes `inject` to cordis, so no plugin is a cordis dependent of another and a hung apply cannot hold a provider's unload.
- **F2.** A timed-out plugin's effects stayed set up. `#fail` runs every disposer the plugin's context handed out.
- **F3.** `startOrder` waited for the last declarer of a service only. `#nextToStart` waits for every other declarer, and breaks a cycle at a plugin whose injected services are all provided now.
- **F4.** Duplicate write caps: the first won, while `tabs` unions them. Writes union them too.

A property that a code change turns red is a bug until the counterexample shows otherwise: reproduce it by hand before touching the property.

## Read a counterexample

fast-check prints `Counterexample: [{"safeMode":…,"plugins":[…]}]` and the violation after `Caused by: Error:`. Plugin `pN` is `plugins[N]`. Read each plugin as: it declares `provides` and `inject`, its apply runs `steps` in order, then `ending` (`return`, `throw`, or `hang` with `release` and the `then` steps it runs after being let go). Release `when-applied` resumes it when plugin `pK`'s apply starts; `after-boot` resumes it after `boot()` returns; `never` leaves it hung. Rerun one case with the printed `seed` and `path` by adding `{ seed, path }` to the `fc.assert` options.

Real bug or harness error:

- Reproduce the counterexample by hand in a scratch file under `.scratch/` with `PluginHost` and plain `apply` functions, the way `packages/plugin-host/test/host.test.ts` does. If it reproduces, it is a real bug. Report it in the code's words and do not edit the property to pass.
- A harness error shows as a violation that contradicts the scenario itself, for example a call recorded `accepted` that the script never made, or a timeout on a plugin with no `hang`. Check `scenario.ts` `runScenario`, which records every call and its outcome.
- `APPLY_TIMEOUT_MS` is 25 ms. A script yields with `await Promise.resolve()` only, so an apply that returns finishes before `settle`'s timer can fire, even on a loaded machine. Do not change `tick` to `setImmediate` or `setTimeout`: one run under load then timed out a returning apply.
- `DISPOSE_DEADLINE_MS` is 200 ms; `shutdown:` reports a dispose that has not returned by then.

## Prove the check can fail

```
node .claude/skills/verify-mishu-formal-plugin-host/scripts/breaks.ts [word...]
```

It applies one hand break at a time to the real source, runs the property that guards it, restores the file in `finally`, and prints `RED` (caught), `GREEN` (missed) or `MISSING` (the break text is gone, so the script needs updating). At the sync commit it prints `17 of 17 breaks caught`. A word filters breaks by name or property. Run `git status` afterwards. If the run was killed, `git diff` shows the one break left behind; `git checkout -- <file>` removes it.

## Coverage record

Sync commit: `93b221b` (the F4 fix, the last product change of fix-plugin-host-findings). The properties describe this code:

| File | Functions | Properties |
|---|---|---|
| `packages/plugin-host/src/host.ts` | `PluginHost.#run`, `PluginHost.#nextToStart`, `PluginHost.#start` (all three `settle` outcomes), `PluginHost.#contextFor` (`provide`, `use`, `contribute`, `effect`, `assertRunning`, the `teardowns` set), `PluginHost.#tearDown`, `PluginHost.#fail`, `PluginHost.#set`, `PluginHost.#missingServiceMessage`, `PluginHost.dispose`, `PluginHost.service`, `PluginHost.status`, `settle`, `declares` | order, containment, blame, rollback, isolation, teardown, shutdown, effects, gate |
| `packages/plugin-host/src/lifecycle.ts` | `canTransition` | blame (an illegal transition throws out of `boot`) |
| `packages/plugin-host/src/host-api.ts` | `checkHostApi` | blame |
| `packages/plugin-host/src/slots.ts` | `SlotRegistry.add`, `list` | rollback, isolation, teardown |
| `packages/plugin-host/src/services.ts` | `defineService`, `checkedService` | gate, order |
| `packages/plugin-host/src/manifest.ts` | `parsePluginManifest` (grants path) | soundness, exactness |
| `packages/plugin-host/src/grants.ts` | `firstGrantOutsideCaps` | soundness, exactness |

When any of these functions changes after the sync commit, rerun the check, rerun `breaks.ts`, and reread the properties against the new code. Move the sync commit forward only after the properties again describe the code at the new commit. `/maintain-formal-verification-skill` covers bringing this back in line after changes that skipped it.

## Not covered

- `inspect.ts` and `cli.ts`: folder loading, `duplicate-name`, and how a folder becomes a `BuiltinPlugin`. A folder's entry may set `essential: true` itself and then loads in safe mode; that is the inspect convention (decision D21), and no third-party loader exists yet.
- The manifest schema beyond grants (`PluginManifest` in `packages/protocol`).
- Calls a still-active plugin makes after `dispose()` (for example from a timer). The generator only resumes plugins that are failed.
- Interleavings inside cordis beyond what the scripts reach: a hung apply resumes only when another plugin's apply starts, or after `boot()` returns. `boot()` starts plugins one at a time, so that is where another plugin's code can run.
- A plugin's own effect teardown that throws or never returns. `dispose()` is bounded against a hung apply, not against hung plugin teardown code. A throwing teardown of a failed plugin is logged through the cordis logger.
- Grant enforcement at run time: no host API takes grants yet, so the only grant gate is the manifest parser.
