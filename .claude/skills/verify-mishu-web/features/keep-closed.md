# Keep closed

The sessions sidebar and the side panel stay open or closed the way the user left them. The choice is saved with the pane widths in `<data dir>/layout.json` (`shown`) and served by `GET /api/layout`, so it survives a reload, a discarded tab and a new release.

## Sub-features

- Each pane has a saved choice, open by default. Hide sidebar, Close side panel, the header toggles and dragging a pane closed change it. A session switch, the Plugins page, Settings, a tab that was hidden and came back, and a reload never change it.
- The side panel opens by itself only for an artifact that arrives live in the session being viewed (and for the user's own clicks that name a tab, such as Work or Review). A replay, a cached transcript that comes back, a resume after a hidden tab and a reload never open it. The conversation state counts each `synced` (`syncs`), and a change that comes with a new count is a replay.
- A sidebar that floats over a narrow window closes after New session there. That close lasts only for the current view and is not saved. When the window is wide again the sidebar returns at the saved choice. Hide sidebar in the floating sidebar is the user's own choice and is saved.

## How to get to it (user POV)

Close the sidebar and the side panel, then switch to another session and back, open Plugins or Settings and come back, or reload.

## Driving it with drive.ts

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-keep-closed
```

Needs a real or built run and `apps/web/dist`. It starts its own server with the fake agent. Unit tests: `apps/web/test/shell-visibility.test.tsx`, `apps/server/test/layout.test.ts`.

## Gotchas

- The sidebar element stays in the page when it is closed (width 0). Test the Show sidebar button, not the element.
- Scenarios of one run share the run's `layout.json`. A scenario that closes a pane leaves it closed for the next one on the same server.
