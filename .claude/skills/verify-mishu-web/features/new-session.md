# New session

The welcome screen starts a session: pick a folder, pick an agent from the registry, write the first message. Sending creates the session and sends the message in one step, then opens the session. With no sessions at all the app opens on this screen.

## Sub-features

- `folder-trigger` is the folder selector in the composer bar, between the attach button and `session-settings`. It names the folder the agent works in, which defaults to the folder of the most recently updated session. Its popover has the path input, the recent folders and Browse, see [folder-picker](./folder-picker.md).
- `session-settings` is one control in the bar under the message. Its label is the agent, plus `, Ask first` when that is on. It opens `session-popover` with an `agent-picker` row (the agent, opening the list) and, for an agent whose strict mode is a session mode, an `Ask before edits` switch (`strict-toggle`). Picking an agent goes back to the rows.
- `model-picker` is a row under `agent-picker` that appears once the chosen agent has run a session on this server (`GET /api/agents/:id/model` answers its model option, current on the remembered model). It opens the same searchable value list as the composer. The pick is sent as `model` with the create request, so the session starts on it and the server remembers it. The control reads `Agent, Model[, Ask first]`. Choosing another agent drops the pick. An agent that never ran here has no row, and Mishu does not start it to find out.
- `agent-picker` lists every agent from `GET /api/agents`. An agent that is not installed is disabled, tagged `Not installed`, and says `<command> is not installed on this machine`. The default is the last session's agent, then the fake agent when the server lists it, then the first installed agent.
- Above the composer an `Empty` says "Start a session" and "Pick the folder and the agent below, then describe the task.". The composer is the Prompt Input composition of the session composer (`InputGroup` with the tray, the field and one bar: attach, `folder-trigger`, `session-settings`, `start-button`). The agent list of `session-settings` is `Item` rows (`agent-option-<id>`, `menuitemradio`).
- `start` sends with Enter or the arrow button. It stays disabled until the folder is absolute and the message is not empty. A failure keeps the text and shows the server's message.
- The sidebar New session row carries `aria-current="page"` while the screen is open.
- `import-entry` is the quiet ghost button "Import an earlier session" above the composer (muted text, a Download icon); it opens the dialog described in [import](./import.md) on the chosen agent.

## How to get to it (user POV)

- Click `New session` at the top of the sidebar (or in the header while the sidebar is hidden), the `+` beside a folder to preselect that folder, or open `#/new`. A fresh installation opens the welcome screen automatically.
- A fresh install with no sessions lands here by itself.

## Driving it with drive.ts

Preconditions: a real-server run (`MISHU_VERIFY_MODE=real`) with a fresh data directory, or a mock run for the layout checks.

- **Run.** `node scripts/drive.ts "$RUN" real-welcome`.
- **Checks.** `[data-testid="new-session"] h1` reads `Mishu`; the sidebar button `aside[aria-label="Sessions"] button[aria-current="page"]` exists; `[data-testid="session-settings"]` reads `Fake agent`; `[data-testid="start-button"]` is disabled. Click the control, then the `agent-picker` row, then every `[data-testid^="agent-option-"]` is listed, and each one with `aria-disabled="true"` says `Not installed`.
- **Fill and send.** `startSessionFromWelcome` in `scripts/scenario.ts` opens the folder popover and replaces the path (`setFolder`), picks the agent through the popover (`pickAgentInSettings`, then `closeSettings`), types in `textarea[aria-label="Message"]` and clicks `[data-testid="start-button"]`. It resolves when the hash becomes `#/sessions/<id>`.
- **Proof.** `real-welcome/welcome.png`, `real-welcome/agent-menu.png`.

- **Model.** Launch with `MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real`, then `node scripts/drive.ts "$RUN" new-session-model`. It runs a first session when the fake agent has none (no Model row before it), then in light and dark: the row and its position, the value list, a pick (the row and the control follow), a switch to Codex and back (the pick is gone), a send with `model` (the agent answers `model: <picked>`, the composer control names it, the route remembers it). Proof: `new-session-model/<theme>-model-row.png`, `-model-values.png`, `-model-picked.png`, `-started.png`.

## Gotchas

- Typing into the folder path with plain `click` plus `insertText` appends to the default value. Use `setFolder`, which opens the popover, replaces the text and closes it.
- The `claude`, `codex` and `opencode` entries show as installed whenever `bunx` or `opencode` is on PATH. Never pick them in a drive: they start a real agent.
