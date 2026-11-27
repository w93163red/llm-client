# Run views

The client of the plugin (`plugins/paper-pipeline/src/client/`) draws a run from two routes of this plugin and the ordinary session routes. This file covers the two routes. The screens, in a browser, are covered by `verify-mishu-web` (`features/paper-pipeline.md`, scenario `real-paper-pipeline`).

## Sub-features

- `views-trajectory` answers `GET /api/paper/runs/:id/trajectory` with `{run, trajectory}`: the run view, and what the upstream `pipeline.py status <run>` printed (passes, stages, rounds, sessions, verdicts, scores, notes, artifacts, the audits in `export`). Mishu does not derive the tree; a status outside `research-pipeline/1` is answered 409 with the reason.
- `views-sessions` adds to each role session of the run view the facts the lane graph's detail pane shows: `startedAt` (the task's first event, or the session's creation), `endedAt` once its turn ended, and `files`, the paths its edit tools wrote inside the run folder, relative to it.
- `views-file` answers `GET /api/paper/runs/:id/file?path=<path in the run folder>` with a file of that run, so a browser on another machine can read a critic's text or download the exported paper. A `.pdf` is `application/pdf`; every other file is `text/plain; charset=utf-8` with `nosniff`. A path outside the run folder (a `..` path, an absolute path, a link that leaves it) is 403, a folder is 400, a missing file is 404.
- `views-slots` contributes the `run` panel tab (`visibleFor: team`, so it shows on a session that has an agent-comms team), the `runs` rail entry and the `settings` page.

## How to get to it (user POV)

- Open Paper runs in the rail, pick a run. The page polls `trajectory` while the run works or waits.
- Open any role session from the page; the Run tab shows its stage, round, role, agent and result.
- Follow a file link on a stage or in the Outputs list to read it or download the paper.

## Driving it with curl helpers

Preconditions: baseline.

- **Run it.** `$S/drive.sh views` runs a whole canned run with a winning ablation refinement and checks every item below.
- **Trajectory.** `$S/call.sh GET /api/paper/runs/<id>/trajectory` shows `run.status`, `trajectory.passes[].cause` (`start`, `ablation-refine`), and each session's `verdict`, `outcome` and `note`.
- **File.** `curl -sS -o /dev/null -w '%{http_code} %{content_type}' "$MISHU_VERIFY_URL/api/paper/runs/<id>/file?path=pass-1/07-paper/paper/main.pdf"` answers `200 application/pdf`.
- **Refusals.** `path=..%2F..%2Fsettings.json` answers 403, `path=target` answers 400, an unknown run answers 404 on both routes.

## Gotchas

- The route runs `pipeline.py status` once per request (about 0.1 s). The client asks every 2 s while the run works or waits, and every 15 s after it finished, and not at all while the browser tab is hidden.
- A file path is relative to the run directory; an absolute path inside it is accepted too, because the gates name the plan by absolute path.
- The file route never writes. Files over 16 MB are refused with 400.
- The `trajectory` route reads the upstream folder the run started with (`run.upstream`), not the folder in the settings now.
