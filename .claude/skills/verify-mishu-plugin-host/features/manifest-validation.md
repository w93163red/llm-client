# Manifest validation outcomes

A plugin author points the host at a folder and learns whether the folder is a plugin, why a manifest is refused and where, and whether the entry file loads.

## Sub-features

- `manifest-not-bundle` reports a folder with no `package.json` or no `mishu` key as `not-bundle`.
- `manifest-invalid-path` reports `invalid-manifest` with the path of the first failing field.
- `manifest-malformed-json` reports unparsable JSON as `invalid-manifest` with an empty path.
- `manifest-grant-caps` refuses a grant outside the caps and accepts it when the caps cover it.
- `manifest-entry` reports `entry-unloadable`, `entry-invalid` and `no-host-entry`.
- `manifest-duplicate-name` rejects the second folder that carries a used name.

## How to get to it (user POV)

- Run `npm -w @mishu/plugin-host run inspect -- <plugin-dir>...` on the folders.
- Pass `--caps grants.json` to state what the profile allows.

## Driving it with the inspect command

Preconditions:

- `bin/doctor.sh` exits 0 and `RUN_DIR` is set.

- **All outcomes at once.** Run `bin/drive.sh manifest-validation`. The first scenario `default-caps` lists ten folders. `report.json` shows `ok` rejected as `invalid-manifest` at `mishu.grants.writes.0`, `bad-export` at `exports["."]`, `malformed-json` with path `""`, `no-key` and `no-package-json` as `not-bundle`, `no-entry-export` as `entry-invalid`, `client-only` as `no-host-entry`, `greeter-copy` as `duplicate-name`, and the first `greeter` `active`.
- **Caps cover the grant.** The second scenario `with-caps` passes `--caps` with the skills write and `human`. `grants-too-wide` is `active`. `ok` now passes the manifest and fails with `entry-unloadable`, because its `dist/host.js` does not exist.
- **Proof.** Read `$RUN_DIR/manifest-validation/default-caps/report.json` and `assertions.txt`. Every line is `PASS`.

## Gotchas

- With no `--caps` the caps are empty, so any grant is refused.
- Exit code is 0 even when every folder is rejected.
- `path` is `""` for malformed JSON, so test for the key, not for a non-empty value.
- Two different folders with the same `name` are `duplicate-name`. The same folder given twice is reported once.
