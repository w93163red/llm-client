# Shell layout

The app shell has a left rail, a sessions sidebar grouped by working folder, a main column with a header and the conversation, and a right panel. A parent session shows a child-count chip and its subagent sessions are not nested under it.

## Sub-features

- `rail` shows Chat, Search, Plugins, Terminal and Settings.
- `folders` groups root sessions by working folder, with Older and Archived collapsed rows.
- `child-chip` shows the subagent count on the parent row only.
- `bridge-widget` shows the Agent bridge status row at the bottom of the sidebar: a flat row with no fill or ring, a hairline above it, the icon, the name with a status dot and the agent count.
- `search-field` is the flat search field at the top of the sidebar: a subtle translucent fill, no ring at rest, an accent ring on focus.
- `header` shows crumbs (folder / title), the mode tag, the agent chip and the panel toggle.
- `composer-chrome` shows the agent chip, permission mode chip, context meter, model chip and send or stop button.

## How to get to it (user POV)

- Open the app at `/?mock=1`. The first running root session is selected.
- Hide and show the sidebar with the `Hide sidebar` and `Show sidebar` buttons.

## Driving it with drive.ts

Preconditions: the run is healthy and no other tab holds the session open.

- **Load.** Run `node scripts/drive.ts "$RUN" shell-layout`. The page opens at `?mock=1&theme=light` and waits for `[data-testid="session-row"]` and the first transcript text `Root cause`.
- **Rail.** The scenario reads the `aria-label` of every button in `nav[aria-label="App"]`. It expects Chat, Search, Plugins, Terminal and Settings, in that order, plus the theme toggle.
- **Folders.** `[data-testid="folder-group"] button[aria-expanded]` texts start with `relay-sdk` and `docs-site`.
- **Child chip.** Exactly one `[data-testid="child-chip"]` with text `3` and the title `3 subagents: 1 running, 1 done, 1 failed`. Clicking it opens the Tasks tab.
- **Flat sidebar.** `node scripts/drive.ts "$RUN" flat-sidebar`. In light and dark it reads the computed style of the search field (`label` around `input[aria-label="Search sessions"]`) and of `[data-testid="bridge-widget"]`: a fill but no `inset` shadow on the field, an accent-coloured ring after a click into it, and a transparent background with no shadow on the bridge row. Proof: `flat-sidebar/{light,dark}-sidebar-{rest,focus}.png` (2x crops of the sidebar) and `flat-sidebar/{light,dark}-{rest,focus}.png`.
- **Proof.** `shell-layout/chat-light.png`. Compare with `.work/mockup/shots/chat-light.png`.

## Gotchas

- The transcript auto-scrolls to the bottom, so the top of the screenshot shows the middle of the conversation.
- Folder order follows the newest session's creation time, so it is stable while sessions stream.
