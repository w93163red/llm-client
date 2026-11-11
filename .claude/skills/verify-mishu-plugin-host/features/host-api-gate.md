# Host API gate

A plugin that declares `mishu.minHostApi` is checked against the host's API version (1.0) before it starts. A newer requirement and an older, incompatible major each fail with their own code.

## Sub-features

- `gate-too-old` fails a plugin that needs a newer host with `host-too-old`.
- `gate-unsupported` fails a plugin built for an older incompatible API with `host-api-unsupported`.
- `gate-compatible` starts a plugin that asks for 1.0.

## How to get to it (user POV)

- Run the inspect command on plugin folders whose `package.json` sets `mishu.minHostApi`.

## Driving it with the inspect command

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set.

- **Gate.** Run `bin/drive.sh host-api-gate`. The report has `hostApi` `1.0`.
- **Too old.** `future-api` (`9.0`) is `failed`, code `host-too-old`, message `needs host API 9.0; this host provides 1.0`.
- **Unsupported.** `legacy-api` (`0.5`) is `failed`, code `host-api-unsupported`, message `built for host API 0.5; this host provides 1.0`.
- **Compatible.** `current-api` (`1.0`) is `active`. `startOrder` is `["current-api"]`, so the refused plugins never ran `apply`.
- **Proof.** Read `$RUN_DIR/host-api-gate/run/report.json` and `assertions.txt`.

## Gotchas

- A plugin with no `minHostApi` skips the gate.
- `minHostApi` must look like `1.0`. A malformed value is `invalid-manifest`, not a gate failure.
