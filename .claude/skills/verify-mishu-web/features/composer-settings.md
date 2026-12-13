# Composer settings

The bar under the message box has one settings control instead of a chip per option. In a session it names the model and the effort and opens a popover with every config option the agent advertises. On the new-session screen it names the agent and opens a popover with the agent list and the `Ask before edits` switch.

## Sub-features

- `summary` is the label of `config-settings`: the model and the effort found by category, joined with `, `. An agent with neither shows `Settings`; an agent with no options shows no control.
- `popover` is `config-popover` (session) or `session-popover` (new session), opening above or below the control. A press outside closes it.
- `rows` are one per option in the agent's order. A select row opens its values and a boolean row is a switch. A pick goes back to the rows.
- `keyboard` opens with Enter or Space, focuses the first row (or the search box of a list of five or more values, a cmdk combobox that keeps focus and moves the highlighted value with ArrowDown and ArrowUp), moves between rows with ArrowDown and ArrowUp, goes back with Escape, closes with a second Escape and returns focus to the control.
- `new-session` shows no agent chip and no ask-first chip. `agent-picker` is a row, and `strict-toggle` a switch row that appears for an agent with a session-mode strict mode. `model-picker` sits between them once the agent has run a session here, see [new-session](./new-session.md).

## How to get to it (user POV)

- Open a session and click the control left of Send, or open `#/new` and click the control under the message box.

## Driving it with drive.ts

Preconditions: a real run with the fake Codex profile: `MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real launch.sh`.

- **Run.** `node scripts/drive.ts "$RUN" composer-settings`. It runs once with `?theme=light` and once with `?theme=dark`.
- **Screenshots.** `<theme>-new-session-settings.png`, `-new-session-agents.png`, `-new-session-ask-first.png`, `-composer-settings.png`, `-composer-model-values.png` under `composer-settings/`.
- **Checks.** One control and no chip on the new-session bar, focus on the first row, ArrowDown to `strict-toggle`, Enter turns it on and the control reads `Codex, Ask first` (`Codex, <model>, Ask first` once Codex has run here), Escape returns focus to the control, and the composer control shows a `model, effort` summary.

## Gotchas

- The popover is a portal outside `composer`. Rows and values exist only while it is open. Use `openConfigSettings`, `chooseConfig`, `configValues`, `pickAgentInSettings` and `closeSettings` from `scripts/scenario.ts`.
- `Page.pressChord` sends the key without text, so it cannot activate a focused button. Use `Page.pressEnter` for Enter.
- The new-session screen defaults to the agent of the last session. Run `real-welcome` on a fresh launch, or before `composer-settings`, which leaves a Codex session behind.
