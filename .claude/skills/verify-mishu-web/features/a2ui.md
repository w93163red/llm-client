# A2UI surfaces

An agent shows the user an interactive UI declared as A2UI v1.0 JSON (the `show_ui` tool of the `a2ui` plugin). Mishu renders it inline in the transcript, where the call happened, themed with its own tokens in light and dark. When the user presses a button, the action goes back to the agent as the next user message, which the transcript shows as one compact line.

## Sub-features

- `render` shows one surface block after the tool row, with Markdown text, a text field, a mutually exclusive choice list and a button, loaded from a lazy chunk.
- `input` keeps what the user types and picks in place while the agent updates the surface.
- `action` posts the action with its resolved context, shows "Sent to the agent", and renders the stored user message as `You chose <name> in <surface>` with the context beside it, no bubble and no raw JSON.
- `update` applies the agent's `updateDataModel` to the same block, still one surface.
- `replay` shows the same surface, its update and the action line again after a reload.
- `narrow` fits a 360 px window with no horizontal overflow.
- `delete` removes the surface for `deleteSurface`, also after a reload.

## How to get to it (user POV)

- Ask an agent that has the `show_ui` tool for a form or a choice. Fill it and press its button.

## Driving it with drive.ts

Preconditions: a real run (`MISHU_VERIFY_MODE=real`).

- **Run.** `node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-a2ui`. The scenario starts a fake-agent session whose first prompt is `call show_ui {...}` with a createSurface that carries a Card, a Column, a TextField, a ChoicePicker, a status Text bound to `/status` and a Button. Handles: `[data-testid="a2ui-block"]`, `[data-testid="a2ui-surface"]`, `[data-testid="a2ui-action-line"]`, `[data-testid="a2ui-status"]`, `[data-testid="a2ui-problem"]`.
- **Screenshots.** `form-*`, `acted-*`, `narrow-*` (light and dark) and `deleted` in `$RUN/real-a2ui/`.

## Gotchas

- The fake agent answers an A2UI action by calling `show_ui` with an `updateDataModel` for `/status`, so the status text reads `Received <name>: <context>`.
- Component ids in A2UI v1.0 must be identifiers: no hyphens.
- Type into the text field with `page.type` (real input events); the choice picker is driven by clicking the option label.
