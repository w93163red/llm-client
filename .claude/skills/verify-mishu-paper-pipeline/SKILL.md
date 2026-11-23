---
name: verify-mishu-paper-pipeline
description: Use to prove that Mishu's paper-pipeline plugin drives a research pipeline run through the real server. Launches the dev server with the fake ACP agent playing every role (a prompt hook writes each role's artifact), points the plugin at a harness upstream whose whole-pipeline loop.py wraps the real peer-review-drafting loop.py, then drives a run from an uploaded PDF to done, the new-data, budget, input-changed and stalled gates, an invalid artifact sent back to its role, a SIGKILL restart and a disable and enable in the middle of a step, all through /api/paper and the public session API. Reach for it after any change under plugins/paper-pipeline, apps/server/src/paper.ts, packages/protocol/src/paper.ts or the fake agent's prompt hook.
---

# Verify the Mishu paper pipeline

The built-in plugin `plugins/paper-pipeline` is the orchestrator of a paper run. It calls the upstream `loop.py next <run>`, starts every role as an agent-comms assign child of the run session with the step key on the first line of its task (`Paper run step <run>/<pass>/<step>/<round>/<task>`), waits for that child's first turn end, and calls `next` again. This skill runs that loop for real: the server, HTTP, the session store, agent comms, ACP over stdio and the real `peer-review-drafting/scripts/loop.py`. Only the agent is fake.

Two pieces stand in for parts that do not exist yet or cost money:

- **The harness upstream.** The whole-pipeline skill (`skills/paper-pipeline`, task U0) is not written yet. `launch.sh` builds `<scratch>/upstream/skills/` with `scripts/harness-loop.py` as `paper-pipeline/scripts/loop.py` and links to the real `peer-review-drafting`, `paper-orchestra` and `scholar-peer` of `~/.worktrees/paper-auto-research-stages` (override with `MISHU_PAPER_UPSTREAM`). Its `init` writes canned idea, results, ablations and codebase beside the run and starts a real peer-review-drafting run; every other command is the real `loop.py`. So the steps are draft, review, plan, code, enhance, which the view places under 3.5-3.6. This is a test harness. A real run starts at 3.1.
- **The fake agent's prompt hook.** `MISHU_FAKE_PROMPT_HOOK` points the fake agent at `plugins/paper-pipeline/test/harness/role.ts`. For a prompt with a step key it writes the artifact the step names in the run directory (the session's cwd) and answers `attempt <n> of <step>/<round>/<task> wrote <files>`. Other prompts (the run chat) go to the fake agent's normal flows. `<scratch>/scenario.json` steers it: `scores` per review round, `tasks` for the planner, `skip` (the first n attempts write nothing), `broken` (the first n reviews have score 99), `hold` (wait until a file exists).

Prerequisites: `node` 24 or newer, `npm`, `python3` 3.11 or newer, `curl`, `jq`, `lsof`, and a checkout of paper-auto-research with `skills/peer-review-drafting`. All scripts are in `.claude/skills/verify-mishu-paper-pipeline/scripts/`; below, `S` is that directory.

```bash
S=.claude/skills/verify-mishu-paper-pipeline/scripts
```

## Launch

```bash
$S/launch.sh
```

Runs `npm run dev:server` through the shared `isolated_run` helper on a free port, with a throwaway data dir under `.scratch/verify-paper-pipeline/<timestamp>/data` (gitignored), the prompt hook and the scenario file in its environment. When the server answers, it sets the paper settings through `POST /api/paper/settings`: the harness upstream, `fake` for the run chat and for every role. It prints `ready: <url> (pid <pid>)` and the evidence dir. It refuses to start while a recorded run is alive; run `$S/cleanup.sh` first.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Checks the recorded pid, the fake agent, that `paper-pipeline` is active and contributes its rail entry, that the settings name the harness upstream and `fake` for every role, that the harness `loop.py` and the linked real skill are there, and that the data dir is inside the scratch folder. Any `FAIL` line means stop, clean up and launch again.

## Drive

```bash
$S/drive.sh all
```

Runs the flows `happy`, `new-data`, `stalled`, `budget`, `invalid`, `inputs`, `reapply` and `restart`, in that order; `restart` kills the server, so it runs last. Name flows to run only those, for example `$S/drive.sh happy restart`. Each flow writes its scenario, uploads a PDF through `POST /api/paper/uploads`, starts a run with `POST /api/paper/runs`, waits on `GET /api/paper/runs/:id`, answers gates with `POST /api/paper/runs/:id/gates/:gate`, and reads which steps ran from the first line of each child's `delegation.prompt` in `GET /api/sessions`. It prints `PASS` or `FAIL` per check and exits non-zero on any failure. `features/README.md` and its feature files say what each flow proves.

Helpers for manual driving:

- `$S/call.sh METHOD PATH [JSON]` sends one request and saves request, status and body in the evidence dir. `EXPECT=404` requires a status.
- `$S/wait-status.sh SESSION_ID STATUS [SECONDS]` waits for a session's live status.
- `$S/sse.sh SESSION_ID NAME [SECONDS]` saves a session's raw event stream as `sse-NAME.txt`.
- `$S/crash.sh` sends SIGKILL to the server's process tree, the agents and the hooks included, and waits until the port is free.
- `$S/relaunch.sh` starts the server again on the same data dir, port and environment.

## Evidence

Evidence goes to `<main checkout>/.work/verify-evidence/paper-pipeline/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`): one request, status and response file per `call.sh`, `upload-<flow>.json`, `scenario-<flow>.json`, `run-<flow>*.json` snapshots of the run view, `settings.json`, `upstream.txt` (which paper-auto-research commit the harness linked), `server.log`, one `server-<n>.log` per relaunch, `crashes.txt` and `drive-summary.txt`. Proof standards:

- Public routes only. The scripts never write into the data dir. They write the scenario file and, in `inputs`, the harness's input file beside the run directory, which is what a user editing their results does.
- Prove a step by the session that ran it and by the file the real `loop.py` accepted, not by a 201 alone.
- Everything but the agent and the 3.1 to 3.4 outputs is the production path. A run with real agents is task E1; say so when you did not run one.
- Report a flow you could not reach with the command you tried and the unmet precondition.

## Cleanup

```bash
$S/cleanup.sh
```

Stops the recorded pid and the processes below it (never by name), confirms the port is free, removes the scratch dir (data dir, harness upstream, scenario) and the state file, and keeps the evidence. It prints the evidence path and file count. Run it after every attempt, including failed ones.

## Helpers

`launch.sh`, `doctor.sh`, `drive.sh`, `call.sh`, `wait-status.sh`, `sse.sh`, `crash.sh`, `relaunch.sh`, `cleanup.sh` are executable and shown above. `lib.sh` is sourced by the others and holds `serve`, the one place the server starts. `harness-loop.py` is copied into the harness upstream by `launch.sh`. `call.sh`, `wait-status.sh`, `sse.sh` and `cleanup.sh` are links to `scripts/verify/`.
