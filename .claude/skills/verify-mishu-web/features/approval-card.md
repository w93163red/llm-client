# Approval card

When an agent asks for permission, a card replaces the composer. It names the tool and path, previews the diff and offers Stop, Reject, Allow once and Always allow, mapped to the option kinds the agent sent. The card stays until the request is resolved.

## Sub-features

- `card-replaces-composer` hides the composer while a request is pending.
- `diff-preview` shows the changed lines and the `+n −n` counts.
- `answer-kinds` maps Reject to `reject_once`, Allow once to `allow_once` and Always allow to `allow_always`.
- `card-stop` cancels the turn from the card (see stop-during-permission.md).
- `waiting-row` marks the tool row as waiting for approval.
- `needs-you` shows the session in the Active list as `needs you` until answered.

## How to get to it (user POV)

- Click `Add request tracing hooks` in the Active list or the sessions list.

## Driving it with drive.ts

Preconditions: fresh page load, because answering changes the mock's session.

- **Open.** Run `node scripts/drive.ts "$RUN" approval-card`. The page opens at `?mock=1&theme=light#/sessions/s-tracing`.
- **Before.** `[data-testid="approval-card"]` is present, `[data-testid="composer"]` is absent, the button texts read `Stop, Reject, Allow once, Always allow`. Screenshot `approval-card/before-allow-once.png`.
- **Answer.** Real mouse click on `[data-testid="permission-allow_once"]`.
- **After.** The card disappears, the composer returns, and an assistant text containing `Applied the edit` streams in. The `needs-you` group in the Active list becomes empty. Screenshot `approval-card/after-allow-once.png`.

## Gotchas

- Run this scenario on a fresh load. After Allow once the mock session is idle and cannot be asked again without a reload.
- The Reject path ends the run with no follow-up text. Drive it by replacing `permission-allow_once` with `permission-reject_once` in a copy of the scenario.
