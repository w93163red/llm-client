# Streaming chat

The conversation shows the user's messages as bubbles, the assistant's reply as markdown that streams in, one disclosure row per tool call, and a working row while the agent runs. The composer sends a message with Enter.

The transcript is drawn from the AI SDK `Chat` of the session (see SKILL.md, Chat bridge): a user message is `Message align="end"` with a muted `Bubble`, a reply is `Message` with the Markdown of the reply, and the footer actions are ghost icon buttons in `MessageFooter`.

## Sub-features

- `markdown-stream` renders streamed deltas as markdown with inline code and code blocks.
- `tool-rows` shows one row per tool call with title, summary and counts, shimmering while running.
- `working-row` shows `<Agent> is working, 1m 12s` and `N shell in background`.
- `send` sends a typed message and streams a reply.
- `stop` offers Stop while the agent runs and the box is empty.

## How to get to it (user POV)

- Open a running session such as `Fix flaky retry test`.
- Create a session with the folder’s `New session` button in the sidebar: the welcome screen takes the first message (see new-session.md).

## Driving it with drive.ts

Preconditions: fresh page load, mock backend.

- **Working row.** Run `node scripts/drive.ts "$RUN" streaming-chat`. `[data-testid="working-row"]` matches `Claude Code is working, <m>m <s>s1 shell in background`.
- **Stream.** The scenario waits for an `assistant-text` block containing `stress loop is still going` and expects at least two inline `code` elements.
- **Tool rows.** Exactly eight `[data-testid="tool-row"]` elements, one per tool call, including the Assign and Handoff rows.
- **Send.** Click `button[aria-label="New session in relay-sdk"]`, type `say hi from the verifier` into `textarea[aria-label="Message"]` on the welcome screen with `Input.insertText`, and click `[data-testid="start-button"]`. The mock opens `#/sessions/s-new-<n>`, `[data-testid="user-bubble"]` shows the text and a reply containing `scripted reply from the mock backend` streams in.
- **Proof.** `streaming-chat/typed.png`, `streaming-chat/reply.png`.

## Gotchas

- The reply text is the mock's canned sentence, so this proves the UI path, not an agent's answer.
- A new session has no folder crumb change until the sessions poll returns, which can take up to two seconds.
