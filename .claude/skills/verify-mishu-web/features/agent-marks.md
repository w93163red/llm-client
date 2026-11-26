# Agent marks

Each agent is shown by its own mark and never by a letter: the Claude spark, the OpenAI Codex mark, the OpenCode square, the DeepSeek whale, the Pi block mark and, for the fake agent, a ring in a square drawn for Mishu. The marks are inline SVG filled with the text colour, so they follow the theme. They are 16 px in the session row, header, composer, approval card and agent menu, and 13 px in the Active list, tool row, Tasks and Messages tabs, the header of a delegated session and the Skills settings. Every mark is an image named after its agent (`aria-label`) and carries no text.

## Sub-features

- `places` finds the marks in the session row, the Active list, the header chip, the composer, a tool row of a delegated task, the Tasks and Messages tabs, the approval card, the header of a delegated session, the new-session bar and the Skills settings, and checks the size, the name, the fill and that no text is inside.
- `distinct` checks that the agent menu shows one mark per listed agent and that no two marks have the same shape, and that the Pi row names its mark and, once chosen, offers Ask before edits.
- `legible` takes the 16 px marks of the agent menu from a screenshot and checks that each one has ink on between 8% and 85% of its box, in light and dark.
- `fake` shows the neutral fake-agent glyph in the agent menu, the header, the row and the composer of a real run.

## How to get to it (user POV)

- Every session row and header carries the mark. Open the new-session screen (`#/new`), open the settings control and choose Agent to see all of them in one list.

## Driving it with drive.ts

Preconditions: a mock run for `agent-marks`, a real run for `real-agent-marks` (it starts a fake session and opens the agent menu; it never picks Claude Code, Codex, OpenCode or Pi).

- **agent-marks (mock).** Light and dark. Screenshots in `agent-marks/`: `chat-*.png`, `tasks-*.png`, `messages-*.png`, `approval-*.png`, `child-header-*.png`, `agent-menu-*.png`, `agent-pi-*.png` (Pi chosen, with the Ask before edits switch), `skills-settings.png`.
- **real-agent-marks (real).** The agent menu with the fake agent and the session of a fake agent in both themes: `real-agent-marks/agent-menu-*.png`, `session-*.png`.

## Gotchas

- A parent rule such as `.btn svg { width: 14px }` beats a class on the mark, so the size is set inline. A mark that is 14 or 12 px in a check means someone moved the size back into a class.
- The paths come from lobehub/lobe-icons (MIT), see `THIRD_PARTY_NOTICES.md`. Do not trace or edit them; replace the path with the upstream one.
- The ink check reads the screenshot at device scale 1, which is what the driver renders.
