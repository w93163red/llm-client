# New session

The welcome screen starts a session: pick a folder, pick an agent from the registry, write the first message. Sending creates the session and sends the message in one step, then opens the session. With no sessions at all the app opens on this screen.

## Sub-features

- `folder` is a text input for the absolute path the agent works in. It defaults to the folder of the most recently updated session. Browse and recent folders sit beside it, see [folder-picker](./folder-picker.md).
- `agent-picker` lists every agent from `GET /api/agents`. An agent that is not installed is disabled, tagged `Not installed`, and says `<command> is not installed on this machine`. The default is the last session's agent, then the fake agent when the server lists it, then the first installed agent.
- `start` sends with Enter or the arrow button. It stays disabled until the folder is absolute and the message is not empty. A failure keeps the text and shows the server's message.
- `draft-row` marks the draft in the sidebar while the screen is open.

## How to get to it (user POV)

- Click the `New session` header button, or open `#/new`.
- A fresh install with no sessions lands here by itself.

## Driving it with drive.ts

Preconditions: a real-server run (`MISHU_VERIFY_MODE=real`) with a fresh data directory, or a mock run for the layout checks.

- **Run.** `node scripts/drive.ts "$RUN" real-welcome`.
- **Checks.** `[data-testid="new-session"] h1` reads `Mishu`; `[data-testid="draft-row"]` exists; `[data-testid="agent-picker"]` reads `Fake agent`; `[data-testid="start-button"]` is disabled. Click the picker, then every `[data-testid^="agent-option-"]` is listed, and each one with `aria-disabled="true"` says `Not installed`.
- **Fill and send.** `startSessionFromWelcome` in `scripts/scenario.ts` replaces the folder text, picks the agent, types in `textarea[aria-label="Message"]` and clicks `[data-testid="start-button"]`. It resolves when the hash becomes `#/sessions/<id>`.
- **Proof.** `real-welcome/welcome.png`, `real-welcome/agent-menu.png`.

## Gotchas

- Typing into the folder with plain `click` plus `insertText` appends to the default value. Use `Page.replaceText`.
- The `claude`, `codex` and `opencode` entries show as installed whenever `npx` or `opencode` is on PATH. Never pick them in a drive: they start a real agent.
