# A2UI surfaces

An agent shows the user an interactive UI, declared as A2UI v1.0 JSON with the basic catalog, through the `show_ui` tool of the `a2ui` plugin. The server checks the call, appends a durable `ui` transcript event, and turns the user's action on the surface into the next user message for that session.

## Sub-features

- `show` accepts a valid call over the per-session HTTP MCP server and appends one `ui` event for the surface, with the whole message batch, and the tool answers at once.
- `reject` answers a tool error for an invalid call, with the JSON pointer of the fault, and appends nothing: a component property of the wrong type, a duplicate `createSurface`, an update for a surface that is not shown, and `callRendererFunction` (`INVALID_FUNCTION_CALL`).
- `update` and `delete` record a later call for the same `surfaceId` as another `ui` event; the web client updates the one block in place and `deleteSurface` removes it.
- `action` is `POST /api/a2ui/sessions/:id/actions` with `{name, surfaceId, sourceComponentId, context}` and an optional `summary` (`{label?, fields: [{label?, value}]}`, at most 20 fields and 200 characters per text, else 400) that the web app resolves from the labels the user saw. The server stores it as `actionSummary` on the user message and the queued message; the fenced text the agent receives does not hold it. On an idle session it starts a turn; during a turn it is queued (`queued.origin` is `a2ui`). The user message starts with `The user acted on the interactive UI you showed with show_ui.` and holds the action in a fenced `json` block. Its `origin` is `a2ui`.
- `action-refused` answers 409 for a surface that is not shown (deleted or never created), 404 for an unknown session, 400 for a body with no name.
- `placement` takes `placement: "inline" | "panel"` beside `messages` in `show_ui` (anything else is a tool error that shows nothing). It is stored on the `ui` event of each surface the call creates with `createSurface`; update and delete events carry none. It replays after a restart.
- `replay` serves the `ui` events again after a restart and still accepts an action for a shown surface.

## How to get to it (user POV)

- The agent calls `show_ui`; the surface appears in the transcript where the call happened. The user fills it and presses its button; the web client posts the action.

## Driving it with curl helpers

Preconditions:

- A launched run (`$S/launch.sh`, `$S/doctor.sh` all `ok`). The `a2ui` plugin is on by default.

`$S/a2ui.sh` runs every check and prints `PASS` or `FAIL` per check; it writes `a2ui-summary.txt`, `events-*.jsonl` and the `sse-*.txt` transcripts into the evidence dir, and exits 1 on any `FAIL`. To drive it by hand, send the fake agent `call show_ui {"messages":[...]}` as a prompt, then `$S/sse.sh $ID show 1` and look for `"kind":"ui"` frames. Post an action with `$S/call.sh POST /api/a2ui/sessions/$ID/actions '{"name":"pick","surfaceId":"form","sourceComponentId":"send","context":{"choice":["b"]}}'`.

## Gotchas

- The fake agent answers a user message that is an A2UI action by saying `ui action <name>: <context>` and calling `show_ui` with an `updateDataModel` for `/status` on the same surface. A surface with no `/status` binding is updated all the same; it only shows nothing.
- `show_ui` is refused unless the session runs a turn, as the agent-comms tools are. A call made by hand outside a turn is a tool error.
- The checks count user messages by origin, so each `show` adds one typed user message.
