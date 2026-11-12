# Agent config chips

The composer shows one chip per config option the agent advertises (model, effort, mode, fast mode, anything else), in the agent's order with the first next to Send. A user changes them in the browser, sees the agent confirm the value, finds them again after a reload and after the agent restarts, and a new session starts on the last confirmed choices.

## Sub-features

- `chips` shows a select option as a menu chip (`data-testid="config-chip-<id>"`, `data-category`) and a boolean option as a switch. The model and the effort are found by category, so Codex's `reasoning_effort` and the fake agent's `thinking_level` both show.
- `confirmed` shows what the agent confirmed, not what was asked: Fast mode stays off while the model is `fake-fast`.
- `restore` crashes the agent, reloads the page, and sends a prompt: the agent resets on load, and Mishu puts model, then effort, then fast mode back with no error row.
- `inherit` starts a new session on the last confirmed model and effort.
- `carry` shows Codex's own order (mode, model, effort and a custom-category option), the agent default with no error for an effort Codex does not offer, and an effort chosen in Codex carrying to the other agent.
- `real-config` (gated) changes the model of real Codex and real Claude through the chips and sends one turn on it.

## How to get to it (user POV)

- Open a session. The chips sit in the composer bar, left of the Send button. A chip opens a list; a list of five or more values has a search box. A switch flips on click.

## Driving it with drive.ts

Preconditions: a real run launched with the fake Codex profile: `MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real launch.sh`.

- **Run.** `node scripts/drive.ts "$RUN" agent-config`. Screenshots `agent-config/effort-menu.png`, `chosen.png`, `restored.png`, `inherited.png`, `codex.png`.
- **Chips and placement.** The chips read `fake-fast`, `Medium`, `Fast mode`, and the model chip's right edge is left of Send and right of the Fast mode chip.
- **Change.** The scenario clicks the effort chip, picks `low`, picks model `fake-smart`, picks effort `high` and flips Fast mode. The prompt `settings` makes the fake agent answer `settings: model=fake-smart effort=high fast=true mode=default`.
- **Restore.** The prompt `crash` kills the agent; after `Page.reload` the chips still read `fake-smart` and `High`; the next `settings` prompt answers with the same line and the error row count has not grown.
- **Real agents.** `MISHU_REAL_CODEX=1 MISHU_REAL_CLAUDE=1 node scripts/drive.ts "$RUN" real-config` (either flag alone runs that agent). It spends two turns per agent: `pong`, then a turn after the model chip changed. It prints the chosen model, what the agent says and what its own log says it ran on.

## Gotchas

- `agent-config` can run any number of times on one launch: it first sets each agent's remembered choices to a known baseline through the chips. Run `real-config` once per launch. It never runs in CI or the release gate.
- The effort values follow the model in the fake agent: `high` and `max` exist only on `fake-smart`.
- `config-value-<value>` is the handle of a menu item, so it is only present while a menu is open.
