# Delete a session

Each session row in the sidebar and the session header have a trash control. It opens a confirm dialog that names the session. While the session runs or waits for approval the control is disabled and its hover text says why. After a delete the UI opens another session, or the welcome screen when none is left.

## Sub-features

- `disabled` shows the control disabled with `data-reason="Stop the session before deleting it"` (also the tooltip text, on a wrapper that takes the keyboard focus while disabled) for a running session, in the header and the row. A press opens no dialog.
- `confirm` opens an alert dialog (`role="alertdialog"`) titled `Delete "<title>"?` with focus on Cancel; Cancel, Escape and a click outside close it, give focus back to the delete control and delete nothing.
- `refused` shows the server's 409 text in the dialog when the session started running after the dialog opened, and the session stays in the list and on disk.
- `moves` opens another session after the open one is deleted; `welcome` opens `#/new` after the last one.
- `cleanup` removes the session files, and kills its terminals.

## How to get to it (user POV)

- Hover a session row (or select it) and press the trash icon, or press the trash icon in the header of the open session.
- Rows in the Active list have no delete control. Each is a shortcut to a session that also has a row in its folder.

## Driving it with drive.ts

Preconditions: a `real` or `built` run.

- **Run.** `node scripts/drive.ts "$RUN" delete-session`.
- **Flow.** Starts `keep me` and a `slow` session. While `slow` runs both controls are disabled. On `keep me`: the dialog, Cancel, then a second dialog during which the scenario prompts `slow` through the API so Delete is refused with 409. After it is idle again, Delete moves to the other session, whose files are gone. Finally it opens a terminal on the last session, deletes it, and expects the welcome screen and a dead shell. Screenshots `running-disabled.png`, `confirm.png`, `refused.png`, `moved.png`, `welcome.png`.

## Gotchas

- The row control is hidden until the row is hovered, focused or selected.
- The sessions list polls every 2 s, so a status change can take that long to reach the control. The scenario waits on the server's status first.
