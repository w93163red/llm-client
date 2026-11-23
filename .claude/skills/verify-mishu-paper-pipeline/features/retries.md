# Stalled and invalid steps

A role session can end without writing its artifact, or write one that fails the upstream's check. Mishu never retries blindly: for an invalid artifact `next` names the session to run again, with the error in its prompt, and a step whose second session also ended without its artifact opens the `stalled` gate.

## Sub-features

- `stalled-gate` opens after two sessions with the same key ended and `next` still names the key; it lists both sessions.
- `stalled-retry` answers the gate with `{"kind":"stalled"}`: exactly one more session starts for that key.
- `invalid-artifact` starts a fresh session for the session `invalid` names, under the key `<key>~<hash of the error>`, with that session's prompt, which ends with the error.
- `run-stop` (`POST /api/paper/runs/:id/stop`) cancels the run's working role sessions and starts nothing more.

## How to get to it (user POV)

- `GET /api/paper/runs/:id` shows `gates[0].kind` `stalled` with `step` (the key) and `sessions`.
- `POST /api/paper/runs/:id/gates/<url-encoded gate id>` with `{"kind":"stalled"}`.
- The fresh session for an invalid artifact is a child of the run session like any role session.

## Driving it with curl helpers

Preconditions: baseline.

- **Stalled.** `$S/drive.sh stalled`. Scenario `skip` `p0/limitations/r0/limitation-extractor` for 2 attempts. The gate lists 2 sessions and 2 children carry the key. After the answer a third one writes `limitations.md` and the verifier starts. The flow then stops the run and checks that no key starts after.
- **Invalid.** `$S/drive.sh invalid`. Scenario `broken` `p0/limitations/r0/limitation-verifier` once (it writes `{not json`). The keys start `p0/limitations/r0/limitation-extractor p0/limitations/r0/limitation-verifier p0/limitations/r0/limitation-verifier~<8 hex> p0/limitations/r1/limitation-extractor`, and the fresh session's task ends with `Fix it:` and `verdict.json: not valid JSON`.

## Gotchas

- The stalled gate id holds slashes; URL-encode it in the route.
- The invalid key carries a hash of the error, so the same error twice is the same step and can stall; a different error is a different step.
