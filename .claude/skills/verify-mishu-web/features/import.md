# Import an earlier agent session

A user brings a conversation an agent already holds (started in the agent's own app or terminal) into Mishu from a dialog, and the next message goes to the same native session, so the agent still remembers everything. The dialog lists the agent's own sessions, newest first, and a transcript marker says where the imported history ends.

## Sub-features

- `import-entry` is the quiet text link "Import an earlier session" under the composer on the new-session screen. It is disabled until an agent is chosen and opens `import-dialog` on that agent. The folder row's menu (`folder-menu`, or a right click on the folder) has "Import sessions from this folder", which opens the dialog filtered to that folder.
- `import-list` shows one `import-row` per session of `GET /api/agents/:id/importable`: title (the agent's own, else its first message), short folder, relative time (`import-when`), message count, and a standing note (`import-standing-note`) that names the agent and asks to close the session there first. `import-store` reads "Read from <store path>". A session updated in the last 10 minutes has the tag "Active recently" (`import-active-tag`) and the line "Active in the last 10 minutes. It may still be open in <Agent>." (`import-active-note`).
- `import-search` filters by title, folder or agent session id (case ignored); `import-folder` filters by folder; a query with no match shows "No session matches." (`import-empty`).
- `import-error` is the server's plain sentence in an alert (`dialog-error`) when an import fails; the dialog stays open, the row's Import is enabled again and no session appears.
- `import-open` is the result of a good Import: the dialog closes, the session opens with the earlier user and assistant messages, the tool rows and the marker (`imported-marker`: `imported-summary` "Imported from <Agent>: <n> earlier messages, last active <ago>." and `imported-files-note` "Files changed before this point cannot be restored. You can still rewind the conversation to any earlier message."). The sidebar lists the session once.
- `import-continue` sends `recall` to the imported session; the fake agent answers `recalled N: [1] <first message> ...`, which proves it has the earlier history. After a reload the transcript is the same, with nothing twice; after a server restart `recall` still has the earlier history.
- `import-again` shows an imported row as "In Mishu" with Open (`import-open` button) and no Import. Open selects the same session and sends no import request.
- `import-rewind` makes the rewind dialog of a message from before the import offer Conversation only and say, on the files choice (`rewind-restore-reason`), "This message is from before the session was imported. Mishu did not watch the files then, so only the conversation can be rewound."; performing it opens a new session whose agent remembers only the earlier messages. A message sent after the import still offers file restore.

## How to get to it (user POV)

- New session screen, "Import an earlier session", or the folder menu in the sidebar, "Import sessions from this folder".

## Driving it with drive.ts

Preconditions: a real or built run only to satisfy the mode check (`MISHU_VERIFY_MODE=real launch.sh`), `apps/web/dist` built (`bun run --cwd apps/web build`), `jq` and `swiftc` on PATH. The scenario starts its own server with `MISHU_FAKE_LIST=1 MISHU_FAKE_FORK=1` and a fresh data dir, so the run's own server is not used.

- **Run.** `node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-import` (about 25 s; 87 checks). It seeds four sessions into the fake agent's store before the browser opens, through `.claude/skills/verify-mishu-server/scripts/seed-external.sh` (it reads `MISHU_VERIFY_DATA` from the environment when set): `imp-active` (updated 2 minutes ago, folder alpha-api), `imp-pine` (3 hours ago, alpha-api, two turns, a tool call in turn 2, first message "Remember: the code word is PINEAPPLE-42."), `imp-long` (1 day ago, beta-docs, a title of about 230 characters with a 60 character word) and `imp-broken` (2 days ago, beta-docs, `SEED_UNLOADABLE` so the import fails).
- **Order.** Entry and list (1100 and 360 px, light and dark), search and folder filter, the failing import and its error (both widths, both themes), the good import, the marker (both widths and themes), `recall`, reload, server restart (`VerifyServer.stop` and `start` on the same port and data dir), `recall` again, the dialog again with Open, the folder menu, the two rewinds, then WebKit snapshots.
- **Layout checks.** `dialogProblems` reads the dialog's box, scroll width, every descendant against the dialog box, and that Import or Open, Close and the search field are inside the window and not covered (`elementFromPoint`). `transcriptProblems` does the same for the marker against the transcript. At 360 px the sidebar and the side panel are hidden first; the shell has no narrow layout of its own and is wider than 360 px even then, so the check is on the dialog and the marker, not on the page.
- **WebKit.** `webkit-snap.swift` is compiled and driven like in `real-paper-lanes`: the dialog (entry clicked) and the imported transcript, at 1100 and 360 px, light and dark, painted at 1x. Every box of the dialog or the marker must lie inside the window, the buttons and the marker lines must be on screen, and at 360 px the marker must not sit under the sidebar or the side panel (a user script hides the sidebar, the click closes the panel).
- **Proof.** `real-import/dialog-list-{wide,narrow}-{light,dark}.png`, `dialog-error-*`, `imported-transcript-*`, `webkit-dialog-*`, `webkit-imported-*`, and `search-empty`, `folder-filtered`, `imported`, `recalled`, `dialog-in-mishu`, `folder-menu`, `folder-scoped`, `rewind-before-import`, `rewound`, `rewind-after-import`.

## Gotchas

- The fake agent drops the seeded `updatedAt` once it takes a prompt, so after `recall` the imported session is the newest row and reads "just now"; the order of the dialog opened later is checked with that in mind.
- The failing import's sentence is the agent's own error and the reason it gave, so it reads "The fake agent could not load that session: the transcript is corrupt".
- A rewind forks a new native session in the agent's store, so the list then holds one more row that is already "In Mishu".
- The folder filter is a `<select>`: the scenario sets it through the native setter and a bubbling `change`, as React needs.
- Never click another agent's chip in the dialog during a drive: it starts that real agent to list its sessions.
- The marker counts turns, one for each message the user sent, so two turns read "2 earlier turns".
