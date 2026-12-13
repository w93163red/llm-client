# Codex failure shown once

When Codex cannot run a turn because the request is over the account's tokens-per-minute limit, the transcript shows one red error row with the agent's own error text, a grey line above it for the transport warning, and a button that opens the model picker. The text is not repeated as an assistant message, and a reload shows the same single row.

## Sub-features

- `error-once` is exactly one `error-row`, the limit text (`Requested 18451`) once in the whole transcript, and no `assistant-text` row for the same words.
- `notice` is the `Falling back from WebSockets to HTTPS transport.` line as its own `notice-row`, outside the error text.
- `pick-model` is the `error-pick-model` button. It opens the composer's settings popover on the model list (`config-menu-model`). The first Escape goes back to the option list and the second closes the popover. It is absent when the session has no model option.
- `replay` is the same single error row and notice after `Page.reload`.

## How to get to it (user POV)

- Start a Codex session on a model whose limit is below the request size and send any message.

## Driving it with drive.ts

Preconditions: a real run with the fake Codex profile, `MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real launch.sh`. The fake profile answers the prompt `ratelimit` with the event sequence recorded from a real Codex session: the systemError status, a message chunk `Warning: Falling back from WebSockets to HTTPS transport. <error>`, then a second chunk with the error alone, both without a message id.

- **Run.** `node scripts/drive.ts "$RUN" codex-rate-limit`.
- **Proof.** `codex-rate-limit/rate-limit-light.png`, `model-picker-open.png`, `rate-limit-dark.png`, and the checks in `result.json`.
- **Break by hand.** `RUN_REAL=$RUN node scripts/breaks-codex-errors.ts` applies eight breaks (the page scenario guards the one in `conversation/chat-blocks.ts`, the Chat's drawing of the replaced reply) and expects `8 of 8 breaks caught`.

## Gotchas

- Run it once per launch. It creates a session in the run's workspace.
- The picker check reads `config-menu-model` and `config-popover`. If the settings control changes those handles, update the scenario.
- A session recorded before this change keeps its old events, so it still shows the repeated text.
