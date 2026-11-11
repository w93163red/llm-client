# Right panel tabs

The right panel shows chip tabs fed by the `panel.tab` slot (Shells, Review, Files) plus a tab per opened subagent transcript. The whole panel can be closed and reopened.

## Sub-features

- `slot-tabs` renders one chip per slot entry, with counts taken from the transcript.
- `shells` lists background shells with state, elapsed time and output.
- `review` lists the files the agent changed with their diffs.
- `files` lists the paths the agent touched.
- `subagent-tab` opens a child session's transcript from the child-count chip, and closes it.
- `panel-toggle` closes the panel with its X and reopens it from the header.

## How to get to it (user POV)

- The panel is open by default. Use `Close side panel` and `Show side panel`.
- Click the child-count chip on `Fix flaky retry test` to open its subagent tabs.
- Click `Review changes` in the header to jump to Review.

## Driving it with drive.ts

Preconditions: fresh page load.

- **Run.** `node scripts/drive.ts "$RUN" panel-tabs`.
- **Tabs.** The `[role=tab]` texts inside `[data-testid="side-panel"]` read `Shells2`, `Review1`, `Files`.
- **Switch.** Click `[data-testid="panel-tab-review"]`, then `[data-testid="panel-tab-files"]`. `review-view` and `files-view` appear.
- **Subagents.** Click `[data-testid="child-chip"]`. Three `[data-testid="panel-tab-subagent"]` appear and the active one shows `Three callers use`. Click `button[aria-label="Close Review the retry patch"]` and two remain.
- **Close.** Click `button[aria-label="Close side panel"]`. `[data-testid="side-panel"]` is gone. Click `button[aria-label="Show side panel"]` and it returns.
- **Proof.** `panel-tabs/shells.png`, `panel-tabs/subagent-tab.png`.

## Gotchas

- Subagent tabs are client state, so a reload closes them.
- The Review and Files tabs are derived from the transcript's tool rows. A session with no edits shows `No edits yet`.
