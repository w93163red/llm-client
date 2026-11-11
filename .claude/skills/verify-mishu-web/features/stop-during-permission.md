# Stop during a permission request

The approval card replaces the composer, so the card carries its own Stop button. Stop cancels the turn. The server resolves the pending request as cancelled, the card goes away, and the session returns to idle. A request that reaches the server after Stop is answered cancelled at once and never shows a card.

## Sub-features

- `card-stop` offers Stop beside Reject, Allow once and Always allow.
- `stop-resolves` removes the card, restores the composer and leaves the session idle.
- `late-request` shows no card when the agent asks after Stop.
- `reload` shows no open card after a reload.

## How to get to it (user POV)

- Send `ask now wait` to a fake-agent session. The agent asks and waits. Press Stop on the card.
- Send `ask after-stop wait`. The agent waits for Stop and then asks. Press Stop in the composer.

## Driving it with drive.ts

Preconditions: a real or built run. The scenario throws in a mock run.

- **Run.** `node scripts/drive.ts "$RUN" stop-during-permission`.
- **Now.** `[data-testid="approval-card"]` appears and `composer` is absent. Click `[data-testid="approval-stop"]`. The card disappears, `composer` returns, `working-row` and `stop-button` are absent, and `GET /api/sessions` reports the session `idle`. After `Page.reload` no card is open. Screenshots `stop-during-permission/card.png`, `stopped.png`.
- **After Stop.** The text `waiting for stop` shows with no card. Click `[data-testid="stop-button"]`, wait 1.5 s, and check that no card appeared, the composer is back and the session is idle, also after a reload. Screenshot `late-request.png`.

## Gotchas

- Each part opens its own session, so the two parts do not share state.
- The scenario does not prove the late request was seen by the server. It proves the user-visible result.
