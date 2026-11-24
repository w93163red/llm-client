---
name: verify-mishu-paper-pipeline
description: Use to prove that Mishu's paper-pipeline plugin drives a ScientistTwo research pipeline run through the real server. Launches the dev server with the fake ACP agent playing every role (a prompt hook writes the upstream canned_run.py artifact for the session key in its task), points the plugin at the real research-pipeline skill of the paper-auto-research stages clone, then drives a run from an uploaded PDF from 3.1 through the I4 and I1 audits to the export, an Ablation critic refinement that wins (a second pass), a Meta-review refinement that loses, every other canned_run.py scenario, the trajectory route (pipeline.py status), the new-data, budget, input-changed and stalled gates, an invalid artifact rerun, stop, a SIGKILL restart and a disable and enable in the middle of a step, all through /api/paper and the public session API. Reach for it after any change under plugins/paper-pipeline, apps/server/src/paper.ts, apps/server/src/paper-views.ts, packages/protocol/src/paper.ts, the fake agent's prompt hook, or the upstream research-pipeline skill.
---

# Verify the Mishu paper pipeline

The built-in plugin `plugins/paper-pipeline` is the orchestrator of a paper run. It calls the upstream `pipeline.py next <run>` (contract `research-pipeline/1`), starts every session it names as an agent-comms assign child of the run session, with the line `Paper run step <session key> (<side>)` and then the prompt `next` gave, waits for that child's first turn end, and calls `next` again. This skill runs that loop for real: the server, HTTP, the session store, agent comms, ACP over stdio and the real `skills/research-pipeline/scripts/pipeline.py` of a clone of the `mishu-stages` worktree of paper-auto-research (or of the checkout `MISHU_PAPER_UPSTREAM` names), which calls the real peer-review-drafting `loop.py` for 3.5. Only the agent is fake.

The fake agent's prompt hook stands in for the agents. `MISHU_FAKE_PROMPT_HOOK` points the fake agent at `scripts/canned-role.ts`, which hands the task to `scripts/canned-role.py`. For a task with a key line it finds that session in `next` for the run directory (the session's cwd), writes its artifact with the upstream `canned_run.canned`, and answers `attempt <n> of <key> wrote <artifact>`. Other prompts (the run chat) go to the fake agent's normal flows. `<scratch>/scenario.json` steers it: `canned_run.py`'s options (`ideas`, `spec`, `ablation`, `review`, `meta`, `method`, `scores`; the hook reads their defaults from `canned_run.py`'s own parser, so a new option needs no change here), and per session key `skip` (the first n attempts write nothing), `broken` (the first n write invalid JSON) and `hold` (wait until a file exists).

Prerequisites: `node` 24 or newer, `npm`, `python3` 3.11 or newer, `curl`, `jq`, `lsof`, and the `mishu-stages` worktree of paper-auto-research at `~/.worktrees/paper-auto-research-stages`, which must have `skills/research-pipeline/scripts/canned_run.py` committed (`MISHU_PAPER_UPSTREAM` names another checkout; `scripts/verify/paper-upstream.ts` is the one place the default lives, shared by every verify script, and `launch.sh` stops with its message when the clone is missing). The skill never reads the user's working checkout and never writes to the source: `launch.sh` clones its committed HEAD into the scratch folder and the runs use the clone, so uncommitted changes there are not part of the run. All scripts are in `.claude/skills/verify-mishu-paper-pipeline/scripts/`; below, `S` is that directory.

```bash
S=.claude/skills/verify-mishu-paper-pipeline/scripts
```

## Launch

```bash
$S/launch.sh
```

Runs `npm run dev:server` through the shared `isolated_run` helper on a free port, with a throwaway data dir under `.scratch/verify-paper-pipeline/<timestamp>/data` (gitignored), the upstream clone in `<timestamp>/upstream`, the prompt hook and the scenario file in its environment. When the server answers, it sets the paper settings through `POST /api/paper/settings`: the upstream clone, `fake` for the run chat and for every role. It prints `ready: <url> (pid <pid>)` and the evidence dir. It refuses to start while a recorded run is alive; run `$S/cleanup.sh` first.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Checks the recorded pid, the fake agent, that `paper-pipeline` is active and contributes its rail entry, that the settings name the upstream clone and `fake` for every role, that its `pipeline.py describe` prints `research-pipeline/1` and `canned_run.py` is there, and that the data dir is inside the scratch folder. Any `FAIL` line means stop, clean up and launch again.

## Drive

```bash
$S/drive.sh all
```

Runs the flows `happy`, `views`, `ablation-wins`, `meta-loses`, `scenarios`, `new-data`, `stalled`, `budget`, `invalid`, `inputs`, `reapply` and `restart`, in that order; `restart` kills the server, so it runs last. Name flows to run only those, for example `$S/drive.sh happy restart`. Each flow writes its scenario, uploads a PDF through `POST /api/paper/uploads`, starts a run with `POST /api/paper/runs`, waits on `GET /api/paper/runs/:id`, answers gates with `POST /api/paper/runs/:id/gates/:gate`, reads which sessions ran from the first line of each child's `delegation.prompt` in `GET /api/sessions`, and reads the trajectory from `GET /api/paper/runs/:id/trajectory`. Each finished run is compared with `canned_run.py` run on its own with the same options: the same set of session keys, and the same end (reason, budget, export with its audits). It prints `PASS` or `FAIL` per check and exits non-zero on any failure. `features/README.md` and its feature files say what each flow proves.

Helpers for manual driving:

- `$S/call.sh METHOD PATH [JSON]` sends one request and saves request, status and body in the evidence dir. `EXPECT=404` requires a status.
- `$S/wait-status.sh SESSION_ID STATUS [SECONDS]` waits for a session's live status.
- `$S/sse.sh SESSION_ID NAME [SECONDS]` saves a session's raw event stream as `sse-NAME.txt`.
- `$S/crash.sh` sends SIGKILL to the server's process tree, the agents and the hooks included, and waits until the port is free.
- `$S/relaunch.sh` starts the server again on the same data dir, port and environment.

## Evidence

Evidence goes to `<main checkout>/.work/verify-evidence/paper-pipeline/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`): one request, status and response file per `call.sh`, `upload-<flow>.json`, `scenario-<flow>.json`, `run-<flow>*.json` snapshots of the run view, `trajectory-<flow>.json`, `settings.json`, `keys-happy.txt`, `upstream.txt` (which checkout and commit ran), `server.log`, one `server-<n>.log` per relaunch, `crashes.txt` and `drive-summary.txt`. Proof standards:

- Public routes only. The scripts never write into the data dir except, in `inputs`, the results file `best.results` names, which is what a user editing their results does.
- Prove a step by the session that ran it and by the file the real `pipeline.py` accepted, not by a 201 alone.
- Everything but the agent is the production path; the artifacts are canned. A run with real agents is task E1; say so when you did not run one.
- Report a flow you could not reach with the command you tried and the unmet precondition.

## Cleanup

```bash
$S/cleanup.sh
```

Stops the recorded pid and the processes below it (never by name), confirms the port is free, removes the scratch dir (data dir, upstream clone, scenario, canned comparison runs) and the state file, and keeps the evidence. It prints the evidence path and file count. Run it after every attempt, including failed ones.

## Helpers

`launch.sh`, `doctor.sh`, `drive.sh`, `call.sh`, `wait-status.sh`, `sse.sh`, `crash.sh`, `relaunch.sh`, `cleanup.sh` are executable and shown above. `lib.sh` is sourced by the others and holds `serve`, the one place the server starts. `canned-role.ts` and `canned-role.py` are the prompt hook. `call.sh`, `wait-status.sh`, `sse.sh` and `cleanup.sh` are links to `scripts/verify/`.

`real-run.sh serve | create ARXIV_ID | status | stop` is not part of the gates above. It runs one paper at minimum budgets with the user's real agents on a headless server under `.scratch/real-run/`, spends agent quota, and is run only when the user asks. It has no `$S/cleanup.sh` step: `stop` ends the server and keeps the data dir as evidence.
