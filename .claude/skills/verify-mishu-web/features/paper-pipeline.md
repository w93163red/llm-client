# Paper pipeline screens

The paper-pipeline plugin ships its own screens in `plugins/paper-pipeline/src/client/`: the run page behind the rail entry Paper runs, the Run tab in the side panel and its Settings page. A user on a remote browser starts a run, reads where it is in the paper's pipeline, answers a decision and reads the result, with no file chooser on the server and no path on the browser's machine.

## Sub-features

- `new-run` is the form behind the New run button, and the page itself when no run exists: upload a PDF, or an arXiv id or link. A local path is refused with a hint. Upload goes to `POST /api/paper/uploads` as `application/pdf`.
- `run-tree` draws one nested tree of Table 1: groups 3.1 to 3.6, their stages, rounds, tasks and role sessions. Every stage is listed, reached or not. The path to the running node is accent, finished work is ink, what is next is hollow. A back edge is a child of the critic that sent it. Several passes are listed one under the other.
- `session-links` name each stage or round as "role, agent judged by role, agent", each a link to its ACP session through `sessionHref`; the working one is accent with a spinner. A session row is named the same way, `<role>, <agent>`, and is itself the link.
- `active-entry` keeps the sidebar's Active list at one entry for the run: the run row reads `Agent, N sessions, folder`, the working role session sits under it, and the finished ones fold into `N finished, not opened yet`.
- `waiting-mark` shows a run that waits on a gate as waiting, not done. The plugin marks the run session through `SessionService.setWaiting(id, reason)`; the session view carries `waitingFor`. The Active list puts the run in the needs-you group with `waiting, <gate kind>` (new data, input changed, budget spent, stalled, problem), the folder list reads the gate kind in the warning colour in place of the age, and the Paper runs rail entry counts the open gates. The mark clears when the gate is answered or the run stops, and is derived again after a restart.
- `status-line` says where the run is in words, with a link to the working session, and "Go to the decision" when the run waits.
- `decisions` sit on the node that waits: a typed form for new data whose boxes are labelled with each task's text from the rebuttal plan, then its id (`Answer for <goal> (task t2)`), the extension of a spent budget with rounds and a reason, accept-changed-input with a reason, try-again for a stalled step or a problem. Each posts to the gate route.
- `run-tab` shows the stage, pass, round, role, agent, state and result of a role session, and a link back to the run, only on a session that has an agent-comms team.
- `outputs-checks` list the exported paper, idea, results and code, and the audits as a table with gaps stated as gaps.
- `settings-page` lists each role under its stage with the installed agents, saves one role at a time, and edits the upstream folder.
- `stop` stops a run after a confirm and shows the run, its running node and its list row as Stopped.

## How to get to it (user POV)

- Click Paper runs in the rail (after the separator). The New run button (`aria-label="New run"`) starts a new run. A run's address is `#/page/paper-pipeline/runs/<run id>`.
- Click a stage's chevron to open it; click a session link to open that session. Open the Run tab on a role session.
- Settings, Paper pipeline.

## Driving it with drive.ts

Preconditions: a real or built run, the `mishu-stages` worktree of paper-auto-research at `~/.worktrees/paper-auto-research-stages` with `skills/research-pipeline/scripts/canned_run.py` committed (`MISHU_PAPER_UPSTREAM` names another checkout), and Chrome.

- **Run.** `node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-paper-pipeline`. The scenario builds the web app into `$RUN/paper-dist`, clones the checkout into `$RUN/paper-ui/upstream`, starts its own server with the fake agent playing every role (the prompt hook of `verify-mishu-paper-pipeline`), and sets every role to `fake`. With the clone missing the scenario fails with one line that says where it looked, and never falls back to another folder.
- **Flow.** Form with a local path and with an arXiv address; an upload; a run held at the ablation critic (running state, path, status sentence, "Open its session", the Run tab and its link back); the held session released, the run finished with two passes (back edge nested under the critic, outputs, the paper downloaded, checks); the sidebar Active list at one entry with the working critic under it, every finished session row read as `<role>, <agent>`, the fold opened; a new-data decision whose run reads waiting in the Active list, the folder list and the rail badge, in light and dark, then answered, its box labelled from the plan, and the mark gone; a run stopped; a 720 px wide window; the Settings page (upstream folder saved, refused when not absolute).
- **Proof.** `real-paper-pipeline/` holds `new-run.png`, `active-unfolded.png`, `running-light.png`, `running-dark.png`, `run-tab.png`, `finished-light.png`, `finished-dark.png`, `finished-back-edge.png`, `decision-light.png` and `decision-dark.png` (the sidebar of both shows the waiting run), `stopped.png`, `narrow.png`, `settings-light.png` and `settings-dark.png`. Look at each one: overlaps, wrapping, the accent only on the running path.
- **Stale build.** The scenario reuses `$RUN/paper-dist` when it exists, so after a change to `apps/web` or the plugin client, delete that folder (or launch a new run) before driving.
- **Server half.** `verify-mishu-paper-pipeline` drives the same routes with curl (`$S/drive.sh views`).

## Gotchas

- The scenario sets `data-theme` for the dark shots; the first shot of a pair is always light.
- The page polls (2 s). A check on a list row waits with `gate`, not a fixed sleep.
- The scenario holds the ablation critic with the paper skill's `hold` map and a release file under `$RUN/paper-ui/`; a crashed run leaves a held session behind, which `cleanup.sh` stops with the server.
- The Run tab is hidden on a session that has no team, so a screenshot of an ordinary session has no Run tab.
