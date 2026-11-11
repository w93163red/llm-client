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
- `MISHU_FORMAL_RUNS=1500 npm run verify:formal:plugin-host` searches harder (about 3 min). Use it after a change to `startOrder`, `#start` or `dispose`.
- One property: `npx vitest run --config packages/plugin-host/test/formal/vitest.config.ts -t 'rollback:'`.
- Expected today: `8 passed | 4 expected fail`. The four `FINDING` tests are known bugs, run as `it.fails` with their counterexample pinned as the first fast-check example.

## What each property says

Boot properties (`packages/plugin-host/test/formal/boot.formal.ts`), checked after `boot()`, again after every hung apply is let go (`settled`), and after `dispose()`:

| Test | Promise | Harm when broken |
|---|---|---|
| `order:` | An active plugin's apply started after an active plugin provided each service it injects, and every `use` returned an active plugin's value. | A plugin runs on a service that is not there or belongs to a dead plugin. |
| `sole-provider:` | With one declarer per service, `missing-service` fails a plugin only when no active plugin provides what it injects. Covers cycles and missing providers. | A healthy plugin fails because of start order. |
| `blame:` | Each end state has its own cause: `disabled` exactly for non-essential plugins in safe mode (and their apply never ran), `host-too-old`/`host-api-unsupported` exactly for a `minHostApi` other than 1.0, `apply-failed` only after a throw, `apply-timeout` only after a hang, `active` only after apply returned. Nothing stays `installed` or `starting`. | Safe mode loads a plugin it should not, or a plugin is blamed for another's fault. |
| `rollback:` | A plugin that is not active has no slot entry and `host.service` returns none of its values. | The UI shows a failed plugin's panels, or a consumer gets a dead service. |
| `isolation:` | Every active plugin keeps all its slot entries, services and live effects, at boot and after hung applies return. No status changes after boot. | One plugin's rollback removes another plugin's work. |
| `teardown:` | After `dispose()` returns, no slot entry, service or effect of an active plugin remains. | Shutdown leaks timers and watchers. |
| `gate:` | The host refuses `provide` of a service not in `provides`, `use` of a service not in `inject`, and every call from a plugin after it failed. | A plugin reaches services it never declared, or a dead plugin keeps acting. |
| `FINDING F1 shutdown:` | `dispose()` returns. | Server `close()` hangs. |
| `FINDING F2 effects:` | A plugin that is not active has no live effect, at boot, after settling and after dispose. | A timed-out plugin's timers and watchers keep running. |
| `FINDING F3 containment:` | `sole-provider` without the one-declarer restriction. | As `sole-provider`. |

Grant properties (`grants.formal.ts`), over random `Grants` and caps:

| Test | Promise |
|---|---|
| `soundness:` | `parsePluginManifest` never accepts a grant that no cap allows. A breach here grants a plugin more than the profile allows. |
| `FINDING F4 exactness:` | It accepts every grant some cap allows, and the `invalid-manifest` path names the first grant no cap allows. |

## Findings at the sync commit

- **F1. `host.dispose()` never returns** when a plugin timed out and injects a service from an active plugin. Plugin `p0` provides `alpha`; `p1` injects `alpha` and its apply never returns. `boot()` ends with `p0 active`, `p1 failed apply-timeout`. `dispose()` awaits `p0`'s fiber dispose; cordis then unloads the dependent `p1`, and that waits for `p1`'s apply. `apps/server/src/server.ts` `close()` awaits `pluginHost.dispose()`, so the server never closes.
- **F2. A timed-out plugin's effects stay set up.** `p0` calls `ctx.effect(setup)` and then never returns. After `boot()` it is `failed apply-timeout`, and its effect is still set up. The effect is torn down only when the apply returns, and never if it does not, even after `dispose()`. The `apply-timeout` branch of `PluginHost.#start` removes slot entries itself (`#dropSlotsNowAndDisposeInBackground`, which calls `#slots.removePlugin`) but leaves effects to `void fiber.dispose()`.
- **F3. `startOrder` waits only for the last declarer of a service.** `p0` provides `beta` and injects `alpha`; `p1` provides and injects `beta`; `p2` provides `alpha`. `providerOf.get('beta')` is `p1`, so the order is `p1, p2, p0`. `p1` finds no `beta` and fails `missing-service`; then `p0` provides `beta` and is active.
- **F4. Duplicate write caps: the first one wins.** Caps `writes: [{mail, push, human}, {mail, push, card}]`, grant `writes: [{mail, push, card}]`. `firstGrantOutsideCaps` takes the first cap with `find` and rejects at `mishu.grants.writes.0.gate`, although the second cap allows it. `tabs` unions every cap of an origin, so the two rules disagree. This only rejects too much; `soundness:` holds.

When a fix lands, its `FINDING` test reports "Expect test to fail". Change `it.fails` to `it`, drop the pinned example if it no longer helps, and move the finding out of this list.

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

It applies one hand break at a time to the real source, runs the property that guards it, restores the file in `finally`, and prints `RED` (caught), `GREEN` (missed) or `MISSING` (the break text is gone, so the script needs updating). At the sync commit it prints `13 of 13 breaks caught`. A word filters breaks by name or property. Run `git status` afterwards. If the run was killed, `git diff` shows the one break left behind; `git checkout -- <file>` removes it.

## Coverage record

Sync commit: `e5490fd` (main, the formal-plugin-host merge). The plugin-host code changed once since `a28074f`: the sicko-followup merge moved the timeout branch's two statements into `#dropSlotsNowAndDisposeInBackground`, with the same effect. At that commit the properties describe this code:

| File | Functions | Properties |
|---|---|---|
| `packages/plugin-host/src/host.ts` | `startOrder`, `PluginHost.#run`, `PluginHost.#start` (all three `settle` outcomes, including the `apply-timeout` branch) and `PluginHost.#dropSlotsNowAndDisposeInBackground`, `PluginHost.#contextFor` (`provide`, `use`, `contribute`, `effect`, `assertRunning`), `PluginHost.#fail`, `PluginHost.#set`, `PluginHost.dispose`, `PluginHost.service`, `PluginHost.status`, `settle`, `declares` | order, sole-provider, containment, blame, rollback, isolation, teardown, shutdown, effects, gate |
| `packages/plugin-host/src/lifecycle.ts` | `canTransition` | blame (an illegal transition throws out of `boot`) |
| `packages/plugin-host/src/host-api.ts` | `checkHostApi` | blame |
| `packages/plugin-host/src/slots.ts` | `SlotRegistry.add`, `removePlugin`, `list` | rollback, isolation, teardown |
| `packages/plugin-host/src/services.ts` | `defineService`, `checkedService` | gate, order |
| `packages/plugin-host/src/manifest.ts` | `parsePluginManifest` (grants path) | soundness, exactness |
| `packages/plugin-host/src/grants.ts` | `firstGrantOutsideCaps` | soundness, exactness |

When any of these functions changes after the sync commit, rerun the check, rerun `breaks.ts`, and reread the properties against the new code. Move the sync commit forward only after the properties again describe the code at the new commit. `/maintain-formal-verification-skill` covers bringing this back in line after changes that skipped it.

## Not covered

- `inspect.ts` and `cli.ts`: folder loading, `duplicate-name`, and how a folder becomes a `BuiltinPlugin`. A folder's entry may set `essential: true` itself and then loads in safe mode; that is the inspect convention (decision D21), and no third-party loader exists yet.
- The manifest schema beyond grants (`PluginManifest` in `packages/protocol`).
- Calls a still-active plugin makes after `dispose()` (for example from a timer). The generator only resumes plugins that are failed.
- Interleavings inside cordis beyond what the scripts reach: a hung apply resumes only when another plugin's apply starts, or after `boot()` returns. `boot()` starts plugins one at a time, so that is where another plugin's code can run.
- Grant enforcement at run time: no host API takes grants yet, so the only grant gate is the manifest parser.
- `await fiber.dispose()` in the `apply-failed` branch: cordis already rolls back a rejected apply, so removing that line changes nothing this check (or `host.test.ts`) can see.
