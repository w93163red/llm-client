# Active list

The Active list under the sessions shows one cross-folder list of live agent runs: sessions that need you first, then running ones, then finished or failed sessions that were not opened yet. Each row has a second line naming the agent and either the parent session or the folder.

## Sub-features

- `order` sorts entries needs-you, running, unseen finished by their most urgent member.
- `grouping` puts each delegated session under its root session, one entry per root. The root row counts all its sessions (`Agent, 40 sessions, folder`), the working and waiting children sit under it, and the finished, not opened ones fold into one line (`N finished, not opened yet`) that opens in place. The header counts entries.
- `subtitle` reads `Agent, from <parent title>` for subagents and `Agent, <folder>` for roots.
- `status-text` shows `needs you`, the elapsed time, `done` or `failed`.
- `open-row` opens the session when its row is clicked.
- `seen` leaves the list once the session is opened.

## How to get to it (user POV)

- The section sits under the folder list in the sessions sidebar.
- Click a row to open that session.

## Driving it with drive.ts

Preconditions: fresh page load so the mock seeds its sessions.

- **Order.** Run `node scripts/drive.ts "$RUN" active-list`. The `data-group` attributes of `[data-testid="active-row"]` read `needs-you, running, running`; the fold line reads `2 finished, not opened yet`, and opening it adds `unseen, unseen`. The header reads `Active2`.
- **Subtitles.** The first row contains `Claude Code, relay-sdk`. A subagent row contains `Codex, from Fix flaky retry test`.
- **Open.** Click `[data-testid="active-row"][data-group="needs-you"]`. The location hash becomes `#/sessions/s-tracing` and `[data-testid="session-title"]` reads `Add request tracing hooks`.
- **Proof.** `active-list/active-list.png` and `active-list-unfolded.png`.

## Gotchas

- Opening an unseen finished session marks it seen, so it leaves the list within two seconds (the list is polled). Do not count unseen rows after opening them.
- Running rows keep creation order on purpose, so a streaming row does not move.
