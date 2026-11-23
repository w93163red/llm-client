# Stalled and invalid steps

A role session can end without writing its artifact, or write one that fails the upstream's check. Mishu never retries blindly: an artifact that fails its check goes to a fresh session of the role that wrote it, with the error text, and a step whose second session also ended without its artifact opens the `stalled` gate.

## Sub-features

- `stalled-gate` opens after two sessions with the same step key ended and `next` still names the step; it lists both sessions.
- `stalled-retry` answers the gate with `{"kind":"stalled"}`: exactly one more session starts for that step.
- `invalid-owner` sends an invalid file to its role (review.json to the reviewer, tasks.json to the planner, the paper to the drafter or the latest enhancer) under the key `<step>~<hash of the error>`, with the error text after the role line.

## How to get to it (user POV)

- `GET /api/paper/runs/:id` shows `gates[0].kind` `stalled` with `step` (the key) and `sessions`.
- `POST /api/paper/runs/:id/gates/<url-encoded gate id>` with `{"kind":"stalled"}`.
- The fresh session for an invalid artifact is a child of the run session like any role session.

## Driving it with curl helpers

Preconditions: baseline.

- **Stalled.** `$S/drive.sh stalled`. Scenario `skip` `review/1/-` for 2 attempts. The gate lists 2 sessions and 2 children carry `1/review/1/-`. After the answer a third one writes the review and the run finishes.
- **Invalid.** `$S/drive.sh invalid`. Scenario `broken` `review/0/-` once. The keys start `1/draft/-/- 1/review/0/- 1/review~<8 hex>/0/- 1/plan/0/-`, and the third session's task contains `rounds/0/review.json: score must be a number from 1 to 10, got 99`.

## Gotchas

- The stalled gate id holds slashes; URL-encode it in the route.
- The invalid key carries a hash of the error, so the same error twice is the same step and can stall; a different error is a different step.
