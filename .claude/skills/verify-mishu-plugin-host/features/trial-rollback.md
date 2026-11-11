# Trial rollback

A plugin that fails while it starts is rolled back completely. Its slot entries disappear, its failure is reported with a code, and the other plugins keep running.

## Sub-features

- `rollback-throw` fails a plugin that throws after it contributed, with `apply-failed` and its message.
- `rollback-timeout` fails a plugin whose `apply` never finishes with `apply-timeout`.
- `rollback-bad-payload` fails a plugin whose contribution breaks the slot schema.
- `rollback-survivors` keeps healthy plugins active with their entries.
- `rollback-hung-consumer` ends the command although a plugin that injects an active plugin's service never finished its `apply`.

## How to get to it (user POV)

- Run the inspect command on a mix of healthy and broken plugin folders. Use `--apply-timeout-ms` to shorten the wait for a hung plugin.

## Driving it with the inspect command

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set.

- **Mixed boot.** Run `bin/drive.sh trial-rollback`. The command is `--apply-timeout-ms 300` with `half-done`, `hangs`, `bad-payload` and `rail-search`.
- **Throw.** `half-done` is `failed`, code `apply-failed`, message `boom after contributing`.
- **Timeout.** `hangs` is `failed`, code `apply-timeout`.
- **Bad payload.** `bad-payload` is `failed`, code `apply-failed`, and the message contains `invalid panel.tab payload for "nameless"`.
- **Slot table.** Every entry in `slots` belongs to `rail-search`. Neither `orphaned-tab` nor `stuck-tab` is listed.
- **Survivor.** `rail-search` is `active`.
- **Hung consumer.** Run `greeter` and `hung-consumer` with `--apply-timeout-ms 300`. `hung-consumer` is `failed` with `apply-timeout`, `greeter` is `active`, every entry in `slots` belongs to `greeter`, and the command exits 0 well inside the watchdog: the host's `dispose()` does not wait for the hung `apply`.
- **Proof.** Read `$RUN_DIR/trial-rollback/run/report.json` and `assertions.txt`.

## Gotchas

- The default apply timeout is 5000 ms. Without `--apply-timeout-ms` the `hangs` scenario takes five seconds.
- The `drive.sh` watchdog kills the command after 30 seconds. A killed run has a non-zero `exit-code.txt` and an empty report.
- There is no retry or re-enable in this version, so a failed plugin stays failed.
