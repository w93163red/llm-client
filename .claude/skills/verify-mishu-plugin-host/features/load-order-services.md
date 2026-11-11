# Load order with services

A plugin that injects a service starts after the plugin that provides it, whatever the listing order, and a plugin whose service is missing fails with a message that names the cause.

## Sub-features

- `order-provider-first` starts the provider before its consumer.
- `order-service-value` hands the provided value to the consumer.
- `order-missing-service` fails a consumer whose service nobody provides, without running its `apply`.

## How to get to it (user POV)

- Run the inspect command on folders whose manifests declare `mishu.builtin.provides` and `mishu.builtin.inject`.

## Driving it with the inspect command

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set.

- **Provider before consumer.** Run `bin/drive.sh load-order-services`. The command lists `consumer`, `orphan`, `greeter` in that order. `startOrder` is `["greeter","consumer"]`.
- **Service value.** The `panel.tab` entry from `consumer` has the label `hello Mishu`, which `greeter` produced.
- **Missing service.** `orphan` is `failed` with code `missing-service` and message `needs service "ghost", which no plugin provides`. `orphan` is not in `startOrder`.
- **Proof.** Read `$RUN_DIR/load-order-services/run/report.json` and `assertions.txt`.

## Gotchas

- `startOrder` records `apply` calls, so a plugin refused before start is absent from it.
- A provider that fails changes the consumer's message to name the provider and its failure.
- A dependency cycle shows up as `missing-service` on the plugins in the cycle, not as a hang.
