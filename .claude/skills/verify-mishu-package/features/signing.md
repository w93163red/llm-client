# Signing

Every Mach-O in the app is signed ad hoc, inside out, and the bundle verifies. Gatekeeper still rejects an ad-hoc app until the user approves it, which docs/install.md explains.

## Sub-features

- `adhoc-verify` `codesign --verify --deep --strict` passes and `codesign -dvv` shows `Signature=adhoc`.
- `nested` the bundled node, the shell binary and any native addon or helper each verify on their own.
- `gatekeeper-rejects` `spctl -a -vv` prints `rejected` and exits 3. That is the expected state for an ad-hoc build.
- `notarize-path` with `SIGN_IDENTITY` and `KEYCHAIN_PROFILE` set the build signs with the hardened runtime and a timestamp, signs the DMG, submits it with `notarytool --wait` and staples it. Off by default. Not run here, because no credentials exist; the commands are pinned by `test/package.test.ts`.

## How to get to it (user POV)

- Open the app; macOS asks the user to approve it in Privacy & Security. After approval it opens normally.

## Driving it with the scripts

- `$S/drive.sh signing`.

## Gotchas

- `--deep` is used only to verify, never to sign: it does not reach Mach-O files in `Contents/Resources`.
- The `spctl` check is green when the app is rejected. If a future build is notarized, flip the expectation in `drive.sh signing` (accepted, `source=Notarized Developer ID`).
