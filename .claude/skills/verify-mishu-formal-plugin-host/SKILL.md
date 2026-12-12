---
name: verify-mishu-formal-plugin-host
description: Property-check Mishu's plugin host (packages/plugin-host) over every generated plugin set and every grant set, with fast-check against the real PluginHost and parsePluginManifest. Use after any change to host.ts, slots.ts, host-api.ts, grants.ts or manifest.ts, to start order, missing-service, trial rollback, timeouts, safe mode, the provide/use gate, slot change notices (`SlotRegistry.subscribe`, `revision`) or grant caps, or when a plugin-host property fails and you must tell a real bug from a harness error.
---

# Formal check of the Mishu plugin host

The plugin host promises a plugin author and the app server that one plugin's failure stays its own, and, since the plugin manager, that a user's enable, disable, retry and remove always end in a state the host can stand behind. The unit tests in `packages/plugin-host/test` check the cases someone wrote. This check generates plugin sets (up to 5 plugins, 3 services, random `provides`/`inject`, random apply scripts that provide, use, contribute, set up effects, yield a microtask, throw or hang, and in a quarter of the sets a second slot subscriber that throws on every notice) and asserts the promises below on every one, against the real `PluginHost`. A second family adds a random sequence of up to 8 operations (`enable`, `disable`, `retry`, `remove`, and `cycle`, which is a cascading disable then enable) on the same kind of plugin set. The model is fast-check over the real host, not TLA+.

The companion skill `verify-mishu-plugin-host` drives the `inspect` command by hand. This skill is the exhaustive-by-generation check.

## Run it

```
bun run verify:formal:plugin-host
```

- About 70 s. 400 plugin sets per boot property, 200 plugin sets with operation sequences per operation property, and 8000 grant pairs per grant property.
- `MISHU_FORMAL_RUNS=1500 bun run verify:formal:plugin-host` searches harder (about 3 min). Use it after a change to `#nextToStart`, `#start`, `#fail` or `dispose`.
- One property: `bunx vitest run --config packages/plugin-host/test/formal/vitest.config.ts -t 'rollback:'`.
- Expected: `21 passed`, no expected fail. `shutdown:`, `effects:`, `containment:` and `exactness:` pin their old counterexample as the first fast-check example.

## What each property says

Boot properties (`packages/plugin-host/test/formal/boot.formal.ts`), checked after `boot()`, again after every hung apply is let go (`settled`), and after `dispose()`. A recording subscriber on `host.slots` (`watchSlots` in `scenario.ts`) stores the revision, the listed entries and each owner's state at every slot notice, the way `PluginManager` follows the registry to push the `plugins` frame:

| Test | Promise | Harm when broken |
|---|---|---|
| `order:` | An active plugin's apply started after an active plugin provided each service it injects, and every `use` returned an active plugin's value. | A plugin runs on a service that is not there or belongs to a dead plugin. |
| `containment:` | `missing-service` fails a plugin only when no active plugin provides what it injects, however many plugins declare a service. Covers cycles and missing providers. | A healthy plugin fails because of start order. |
| `blame:` | Each end state has its own cause: `disabled` exactly for non-essential plugins in safe mode (and their apply never ran), `host-too-old`/`host-api-unsupported` exactly for a `minHostApi` other than 1.0, `apply-failed` only after a throw, `apply-timeout` only after a hang, `active` only after apply returned. Nothing stays `installed` or `starting`. | Safe mode loads a plugin it should not, or a plugin is blamed for another's fault. |
| `rollback:` | A plugin that is not active has no slot entry and `host.service` returns none of its values, and no slot notice, including the ones fired during a failed apply's rollback, shows an entry of a `failed` or `disabled` plugin. A throwing slot subscriber changes none of this. | The UI shows a failed plugin's panels, or a consumer gets a dead service. |
| `isolation:` | Every active plugin keeps all its slot entries, services and live effects, at boot and after hung applies return. No status changes after boot. | One plugin's rollback removes another plugin's work. |
| `notify:` | Every slot notice moves the revision by exactly one and shows exactly one entry added or removed. After boot, after settling and after `dispose()`, the last notice shows what the registry lists. No notice arrives after `dispose()` returns, even when every hung apply then wakes. | The rail badge in an open browser keeps a stale count or a removed panel, because `slotsRevision` did not move or the frame was built before the change. |
| `teardown:` | After `dispose()` returns, no slot entry, service or effect of an active plugin remains. | Shutdown leaks timers and watchers. |
| `gate:` | The host refuses `provide` of a service not in `provides`, `use` of a service not in `inject`, and every call from a plugin after it failed. | A plugin reaches services it never declared, or a dead plugin keeps acting. |
| `shutdown:` | `dispose()` returns, whatever a plugin's apply does. | Server `close()` hangs. |
| `effects:` | A plugin that is not active has no live effect, at boot, after settling and after dispose. | A timed-out plugin's timers and watchers keep running. |

Operation properties (`manage.formal.ts`, runner in `ops.ts`). Each plugin has a list of attempts (`return`, `throw` or `hang`), so a retry can end differently from the first start. The operations include `safeOn` and `safeOff`, and enable and retry may carry `confirmHung`. An essential plugin never injects a service in the generated sets, because a core plugin that needs an optional one would break the dependency property by design. Live fibers are counted from the plugin's own effect and its teardown, not asked of the host. Every status change is recorded with the states, live fibers and unfinished starts of all plugins, and every operation records the plugins before, after its first call and after it. The expected outcome is worked out in the test from the declared services and the states, never asked of the host:

| Test | Promise | Harm when broken |
|---|---|---|
| `dependency:` | At every status change, no plugin is active while a service it injects has no active provider. Covers a provider that stops before its dependents, and a dependent three levels down. | A plugin runs on a stopped service. |
| `fibers:` | A plugin has at most one live fiber, exactly one when active and none otherwise, and an attempt that was retired (a hung apply that wakes after a retry) is refused by the host gate. | A retry leaves two fibers for one plugin, and the old one writes into the new run. |
| `outcome:` | An operation is accepted exactly when the state allows it (enable only `disabled(user)`, retry only `failed`, disable and remove not for an essential plugin and not for a provider with active dependents unless `cascade`), a refusal changes nothing, and a `has-dependents` refusal names exactly the plugins that would stop. | A toggle that should be refused goes through, or a refusal half-applies. |
| `settle:` | Disable then enable ends running or failed. After every operation no plugin is left `starting`, `stopping` or `installed`, a disable ends `disabled`, a remove ends absent, and the dependents of a cascade end `failed`. | A plugin is stuck and the user cannot toggle it. |
| `quarantine:` | An operation changes only its own plugin and the dependents it stops. | One toggle takes unrelated plugins down. |
| `hung:` | A plugin reports exactly the starts that began and never ended (`hungAttempts`, worked out from the attempts the test itself started), and an enable or retry that would run a second copy is refused with `hung-attempt` unless `confirmHung` is set. A refusal changes nothing. | A retry double-binds ports or files without the user knowing. |
| `safe:` | Entering safe mode at run time leaves every non-core plugin `disabled`, keeps the reason of one already disabled (`user`, `config-unreadable`) and gives the rest `safe-mode`, and leaves the core plugins as they were. Leaving it starts exactly the plugins that safe mode held, and enable is refused while it is on. | Safe mode leaves a plugin running, turns a user choice into a safe-mode stop, or starts something the user had turned off. |
| `slots:` | Each start attempt contributes one slot entry. After every operation the registry lists exactly one entry per active plugin and the last slot notice showed that list, and no notice shows an entry of a `failed`, `disabled` or removed plugin. | A disabled or retried plugin's panel stays in the UI, or the browser keeps a frame from before the toggle. |
| `drain:` | `boot` and every operation return, however many applies hang, and `dispose` returns after them. | A hung plugin blocks the queue and the manager. |

Pinned counterexamples (`SUBSCRIBER_THROWS_ON_CONTRIBUTE`, `THREE_DEEP_CHAIN`, `LATE_CALL_AFTER_RETRY`, `UNRELATED_PAIR`, `ESSENTIAL_DISABLED`, `HUNG_RETRY`, `SAFE_MODE_OVER_A_CHAIN`) run first in the properties they guard, so the breaks below do not depend on the random search. A late call through the cordis context is refused by cordis itself once its fiber is disposed, so the retired-attempt check is proven through `ctx.use`, which only the host gate guards.

Grant properties (`grants.formal.ts`), over random `Grants` and caps:

| Test | Promise |
|---|---|
| `soundness:` | `parsePluginManifest` never accepts a grant that no cap allows. A breach here grants a plugin more than the profile allows. |
| `exactness:` | It accepts every grant some cap allows, and the `invalid-manifest` path names the first grant no cap allows. |

## History

The plugin-manager workstream added the operations family and the ten breaks that guard it; evidence of the 27 of 27 run is in `.work/verify-evidence/formal-plugin-host/20261111-plugin-manager/breaks.txt`. The first run of the boot family found four defects: a `dispose()` that hung on a hung consumer, the effects of a timed-out plugin staying set up, `startOrder` waiting for the last declarer only, and duplicate write caps where the first won. All four are fixed in fix-plugin-host-findings (`docs/decisions.md`, D-FX1 to D-FX6). Each has a unit test in `packages/plugin-host/test` and a break in `breaks.ts` that turns its property red.

The formal-plugin-host-sync workstream brought the check in line with the slot notices that run-waiting-state added (RW3): `watchSlots`, the `notify:` and `slots:` properties, the notice clause of `rollback:` and five breaks (`breaks.ts` 40 of 40 caught). Its first run found that a slot subscriber that throws made `SlotRegistry.add` throw after it had listed the entry, so cordis never got the disposer: the contributing plugin failed with `apply-failed`, and its entry stayed listed after the rollback and after `dispose()`. Fixed in the same workstream (`SlotRegistry` reports a listener's throw, as `#announce` does for status listeners), with a unit test in `host.test.ts` and a break in `breaks.ts`. Evidence in `.work/verify-evidence/formal-plugin-host/20261123-sync/`.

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

It applies one hand break at a time to the real source, runs the property that guards it, restores the file in `finally`, and prints `RED` (caught), `GREEN` (missed) or `MISSING` (the break text is gone, so the script needs updating). At the sync commit every break is caught. It takes an exclusive lock (`.scratch/breaks.lock`), refuses to start when `git diff` shows changes in a file it breaks, restores the file on SIGINT and SIGTERM, and checks the diff again at the end, because two overlapping runs once left a break in `host.ts`. If it reports `another breaks run holds`, make sure no run is active and remove that directory. A word filters breaks by name or property. Run `git status` afterwards. If the run was killed, `git diff` shows the one break left behind; `git checkout -- <file>` removes it.


## Coverage record

Sync commit: the formal-plugin-host-sync merge of origin/main (branch `formal-plugin-host-sync`, main at 4a53474). At this commit `bun run verify:formal:plugin-host` passes and `breaks.ts` catches every break in its table. The properties describe this code:

| File | Functions | Properties |
|---|---|---|
| `packages/plugin-host/src/host.ts` | `PluginHost.#run`, `PluginHost.#admit`, `PluginHost.#userHold`, `PluginHost.#nextToStart`, `PluginHost.#start` (all three `settle` outcomes), `PluginHost.#contextFor` (`provide`, `use`, `contribute`, `effect`, `assertRunning`, the per-attempt `teardowns` set), `PluginHost.#retire`, `PluginHost.#fail`, `PluginHost.#set`, `PluginHost.#missingServiceMessage`, `PluginHost.dispose`, `PluginHost.service`, `PluginHost.status`, `settle`, `declares` | order, containment, blame, rollback, isolation, teardown, shutdown, effects, gate |
| `packages/plugin-host/src/host.ts` | `PluginHost.#slots` (the registry and its error report) | rollback, isolation, notify |
| `packages/plugin-host/src/host.ts` | `PluginHost.enable`, `disable`, `retry`, `remove`, `add`, `#takeDown`, `#settleTarget`, `#failDependents`, `#stop`, `#bounded`, `#restart`, `#retryMissingServiceFailures`, `closureOfLostProviders`, `#serialize`, `enterSafeMode`, `leaveSafeMode`, `#startInOrder`, `hungCount`, `#announce` | dependency, fibers, outcome, settle, quarantine, drain, hung, safe, slots |
| `packages/plugin-host/src/lifecycle.ts` | `canTransition` | blame (an illegal transition throws out of `boot`), settle |
| `packages/plugin-host/src/host-api.ts` | `checkHostApi` | blame |
| `packages/plugin-host/src/slots.ts` | `SlotRegistry.add` and its disposer, `#changed`, `revision`, `subscribe`, `list` | rollback, isolation, teardown, notify, slots |
| `packages/plugin-host/src/services.ts` | `defineService`, `checkedService` | gate, order |
| `packages/plugin-host/src/manifest.ts` | `parsePluginManifest` (grants path) | soundness, exactness |
| `packages/plugin-host/src/grants.ts` | `firstGrantOutsideCaps` | soundness, exactness |

When any of these functions changes after the sync commit, rerun the check, rerun `breaks.ts`, and reread the properties against the new code. Move the sync commit forward only after the properties again describe the code at the new commit. `/maintain-formal-verification-skill` covers bringing this back in line after changes that skipped it.

## Not covered

- `PluginManager`'s subscription to `host.slots` (`manager.ts`) and the `slotsRevision` of the server's `plugins` frame: `manager.test.ts` and `apps/server/test/plugin-events.test.ts` pin them. The formal check stops at the registry's notice.
- A slot subscriber that subscribes or unsubscribes while a notice is delivered.
- `manager.ts` and `folder.ts` (`plugins.json`, local folders, fresh imports) and the server routes: `verify-mishu-plugin-host` drives them through the real server (`manager-*` features), and the unit tests in `packages/plugin-host/test/manager.test.ts` and `apps/server/test/plugins.test.ts` pin their values.
- `PluginHost.add` and the options `plugin` (a replacement definition on enable and retry), `disabled` and `configUnreadable`: unit tests only. A plugin whose own teardown hangs is bounded by the apply timeout in `#stop`, and is not generated.
- `inspect.ts` and `cli.ts`: folder loading, `duplicate-name`, and how a folder becomes a `BuiltinPlugin`. A folder's entry may set `essential: true` itself and then loads in safe mode; that is the inspect convention (decision D21), and no third-party loader exists yet.
- The manifest schema beyond grants (`PluginManifest` in `packages/protocol`).
- Calls a still-active plugin makes after `dispose()` (for example from a timer). The generator only resumes plugins that are failed.
- Interleavings inside cordis beyond what the scripts reach: a hung apply resumes only when another plugin's apply starts, or after `boot()` returns. `boot()` starts plugins one at a time, so that is where another plugin's code can run.
- A plugin's own effect teardown that throws or never returns. `dispose()` is bounded against a hung apply, not against hung plugin teardown code. A throwing teardown of a failed plugin is logged through the cordis logger.
- Grant enforcement at run time: no host API takes grants yet, so the only grant gate is the manifest parser.
