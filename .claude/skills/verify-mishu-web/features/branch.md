# Edit, rewind, retry and copy

A user edits an earlier message, rewinds to before it (conversation only, or conversation and files), retries the last reply, or copies a message, from the hover bar or the context menu. A branch is a new session with a marker row, and arrows move between the versions of a message.

## Sub-features

- `branch-bar` shows Copy, Edit and Rewind under each user message and Retry and Copy under the last reply, revealed on hover or keyboard focus, disabled with the reason ("Stop the turn first", the sub-session reason) while a turn runs.
- `branch-menu` adds Edit message and Rewind to before this message to the user-message menu and Retry to the reply menu.
- `branch-edit` turns the bubble into an editor with the original text, an unchecked "Also restore the files" box, Send and Cancel; sending opens the new session.
- `branch-rewind` opens a dialog with the two choices (a radio group: `rewind-keep` and `rewind-restore` are `role="radio"` with `aria-checked` and `data-disabled`), the sentence on how the agent's memory is rebuilt, the changed files and the limits note; confirming opens the new session with the original text in the composer.
- `branch-marker` shows "Branched from <title>" with a link, the memory sentence and, after a file restore, an Undo button.
- `branch-versions` shows `1/2` arrows under the replaced message and under its replacement, and a branch icon in the sidebar row.

## How to get to it (user POV)

- Hover a message and use the small buttons, or right-click it.

## Driving it with drive.ts

Preconditions: a real run launched with `MISHU_FAKE_FORK=1 MISHU_VERIFY_MODE=real`. `node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-branch` drives all of the above, in light and dark and at 360 px, and keeps screenshots under `$RUN/real-branch/`. `scripts/branch-webkit.ts "$RUN"` (a mock run) paints the bar, the editor and the rewind dialog in WebKit at 1x, light and dark.

## Gotchas

- The hover bar needs a real mouse move (`Input.dispatchMouseEvent`); a dispatched `mouseover` does not trigger `:hover`.
- Wait for the rewind dialog's files choice to become enabled: it loads the preview first.
- After a navigation to a session, the transcript reads idle until its stream has synced; wait for a reply before sending.
