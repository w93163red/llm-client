# Right panel tabs

The right panel shows icon tabs fed by the `panel.tab` slot: Work, Review and Files for every session, plus Tasks and Messages from agent-comms when the session's team has more than one member. The whole panel can be closed and reopened. Child sessions never get a tab here; they live in the sidebar Active list (see [Agent comms](./agent-comms.md)).

## Sub-features

- `slot-tabs` renders one icon per slot entry, with a tooltip, accessible name and numeric badge where applicable.
- Work lists tasks, subagents and background shells. Shell rows show state, elapsed time and output.
- `review` lists the files the agent changed with their diffs.
- `files` lists files and folders in the project.
- `comms-tabs` shows Tasks and Messages only for a session in a team, and the child-count chip opens Tasks.
- `panel-toggle` closes the panel with its X and reopens it from the header.

## How to get to it (user POV)

- The panel is open by default. Use `Close side panel` and `Show side panel`.
- Click the child-count chip on `Fix flaky retry test` to open its Tasks tab.
- Click `Review changes` in the header to jump to Review.

## Driving it with drive.ts

Preconditions: fresh page load.

- **Run.** `node scripts/drive.ts "$RUN" panel-tabs`.
- **Tabs.** The `[role=tab]` buttons inside `[data-testid="side-panel"]` show icons and numeric badges. Their accessible names are `Work, 3`, `Review, 1`, `Files`, `Tasks, 3`, `Messages, 1` for `Fix flaky retry test`, and `Work`, `Review, 1`, `Files` for `Add request tracing hooks`. The strip is a Base UI `Tabs`: only the selected tab is in the Tab order, ArrowRight and ArrowLeft move focus between tabs and Enter selects the focused one. At 360 px the scenario checks that all five buttons can be clicked.
- **Switch.** Click `[data-testid="panel-tab-review"]`, then `[data-testid="panel-tab-files"]`. `review-view` and `files-view` appear.
- **Chip.** Click `[data-testid="child-chip"]`. `[data-testid="tasks-view"]` lists three `[data-testid="task-row"]` links, and no `panel-tab-subagent` exists. Click `[data-testid="panel-tab-messages"]` for one queued and one delivered `[data-testid="message-row"]`.
- **Close.** Click `button[aria-label="Close side panel"]`. `[data-testid="side-panel"]` is gone. Click `button[aria-label="Show side panel"]` and it returns.
- **Proof.** `panel-tabs/shells.png`, `panel-tabs/tasks.png`, `panel-tabs/messages.png`.

## Gotchas

- Tasks and Messages appear only after `GET /api/comms/teams` answers, so wait for `panel-tab-tasks` before clicking it.
- The Review tab is derived from the transcript's tool rows. A session with no edits shows `No edits yet`.
