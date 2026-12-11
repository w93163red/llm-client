# A2UI surfaces

An agent shows the user an interactive UI declared as A2UI v1.0 JSON (the `show_ui` tool of the `a2ui` plugin). Mishu renders it inline in the transcript, where the call happened, themed with its own tokens in light and dark. When the user presses a button, the action goes back to the agent as the next user message, which the transcript shows as one compact line.

## Sub-features

- `render` shows one surface block after the tool row, with Markdown text, a text field, a mutually exclusive choice list and a button, loaded from a lazy chunk.
- `input` keeps what the user types and picks in place while the agent updates the surface.
- `action` posts the action with its resolved context, shows "Sent to the agent", and renders the stored user message as one compact line, no bubble and no raw JSON: the label of the pressed button (`Send`), then each field the user filled in as `<label>: <text the user saw>` (`Preference: B) Spaces`). The web app resolves that summary at click time and sends it beside the action, the server stores it on the user message, and the agent still gets the ids and values. An older message with no summary shows `You chose <name> in <surface>` with the raw context.
- `update` applies the agent's `updateDataModel` to the same block, still one surface.
- `replay` shows the same surface, its update and the action line again after a reload.
- `narrow` fits a 360 px window with no horizontal overflow.
- `panel` shows a surface the agent created with `placement: "panel"` as one compact artifact card at the position of its `createSurface` (title from its first Markdown heading or Text, an Open button) and as a live, interactive document in the Artifact tab of the side panel, which opens to it when it arrives (not when a log is replayed). Actions go through the same route, updates and `deleteSurface` follow in place, and several documents get a switch.
- `move` gives an inline surface an "Open in side panel" button; once moved, the inline copy is the card, so the surface never renders twice. A moved surface is a view choice kept until reload.
- `delete` removes the surface for `deleteSurface`, also after a reload.

## How to get to it (user POV)

- Ask an agent that has the `show_ui` tool for a form or a choice. Fill it and press its button.

## Driving it with drive.ts

Preconditions: a real run (`MISHU_VERIFY_MODE=real`).

- **Run.** `node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-a2ui`. The scenario starts a fake-agent session whose first prompt is `call show_ui {...}` with a createSurface that carries a Card, a Column, a TextField, a ChoicePicker, a status Text bound to `/status` and a Button. Handles: `[data-testid="a2ui-block"]`, `[data-testid="a2ui-surface"]`, `[data-testid="a2ui-action-line"]`, `[data-testid="a2ui-status"]`, `[data-testid="a2ui-problem"]`.
- **Panel flow.** The scenario then sends `show_ui` with `placement: "panel"` for a three-tab document (Markdown table, SVG diagram, answer field), types and submits in the panel, moves a second, inline surface into the panel, reloads, opens the card, and deletes the document. Handles: `[data-testid="artifact-card"]`, `artifact-open`, `artifact-surface`, `artifact-page`, `artifact-switch-<id>`, `panel-tab-artifact`, `a2ui-open-in-panel`.
- **Screenshots.** `form-*`, `acted-*`, `narrow-*`, `panel-overview-*`, `panel-diagram-*`, `inline-open-button-*`, `narrow-card-*`, `narrow-panel-*` (light and dark), `after-reload` and `deleted` in `$RUN/real-a2ui/`.

## Gotchas

- The fake agent answers an A2UI action by calling `show_ui` with an `updateDataModel` for `/status`, so the status text reads `Received <name>: <context>`.
- Component ids in A2UI v1.0 must be identifiers: no hyphens.
- Type into the text field with `page.type` (real input events); the choice picker is driven by clicking the option label.
