---
name: verify-mishu-skill-review
description: Use to prove Mishu's self-improving skills feature (plugins/skill-review) through the real server and the fake ACP agent. Launches `bun run dev:server` with a throwaway data dir, drives the settings routes, the tool-call threshold, reset on a skill write, inline and fork runs, wait-until-idle, ownership and size limits, an external skill folder adopted into the library and linked into Claude and Codex (a copy of the user's paper-writing, never the real folder), the user's ownership registry, the copy kept before an edit and its restore, skills pulled from a git repository into the library (a local bare repository in the scratch folder: add, Sync, a skill added and removed upstream, local changes, divergence, a conflict with a user skill, Reset, Remove, no push and no commit, a review that leaves the source untouched), saves evidence and cleans up. Reach for it after any change under plugins/skill-review (the git runner, the sources, the requirement scan included), the session observer or side turns in plugins/acp-runtime, the fake agent's review hooks, or the skill-review routes in apps/server.
---

# Verify Mishu skill review

The skill-review plugin counts tool calls per session from the transcript, and past a threshold asks the agent to patch or add skills in the app's skill library, inline in the same session or in a background fork. This skill starts a real server and drives that through its HTTP API. The agent is the scripted fake ACP agent, which writes whatever the run's plan file says when it gets the review prompt.

Prerequisites: `node` 24 or newer, `bun`, `curl`, `jq`, `lsof`, `shasum`. Run from any directory inside the repo.

```bash
S=.claude/skills/verify-mishu-skill-review/scripts
```

## Isolation

Each run picks a free port and its own data dir under `.scratch/verify-skill-review/<timestamp>/data` (gitignored). The skill library of the run is `<data>/skills`. `launch.sh` refuses to start while a run is alive, and every other script drives only the instance in `.scratch/verify-skill-review/current.env`.

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the library or a publish folder is outside `$MISHU_VERIFY_SCRATCH`. `launch.sh --real` runs the real Claude and Codex adapters on the real `HOME` and still publishes into the scratch folders, so `real-review.sh` skips the checks that a real agent lists or loads the written skills. Those checks need `MISHU_VERIFY_REAL_FOLDERS=1 launch.sh --real --real-folders`, which publishes into `~/.claude/skills` and `~/.agents/skills` on purpose, and which `real-review.sh` cleans up when it ends. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## Launch

There are three launch modes. Each needs its own server, because fork support and the timings are fixed at start:

```bash
$S/launch.sh                                  # fake agent without session/fork
$S/launch.sh --fork --delay-ms 2500           # with session/fork; each review takes 2.5 s
$S/launch.sh --fork --idle-ms 1000            # the idle fallback is 1 s instead of the default 6 s here
$S/launch.sh --pi                             # Pi sessions on the scripted model: drive.sh pi
```

It prints `ready: <url>` and the evidence and data dirs. The server log is `<evidence>/server.log`. If it exits early the log is printed; run `$S/cleanup.sh` before trying again. The picked port is released before the server binds it. When a stranger takes it in between and the server dies with `EADDRINUSE`, `launch.sh` picks again, up to five times. To rehearse that, run it with `MISHU_VERIFY_PORT_PICKER=$PWD/scripts/verify/steal-port-picker.ts` and `MISHU_VERIFY_PICKER_STATE=<scratch dir>`: the first pick is taken 100 ms later, and stderr shows `a port was taken after it was picked` before the run comes up.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Checks the pid, that the port belongs to our process tree, that `GET /api/skill-review/settings` answers with the defaults (on, 15 calls, inline) and a library under our data dir, that the `settings.section` slot carries the plugin's entry, and that the fake agent is installed. Any `FAIL` line means stop.

## Drive

Read `features/README.md`, then the feature file for the change. `drive.sh` runs a scripted set per launch mode and prints PASS or FAIL lines:

```bash
$S/launch.sh && $S/doctor.sh && $S/drive.sh basic && $S/evidence.sh && $S/cleanup.sh
$S/launch.sh --pi && $S/doctor.sh && $S/drive.sh pi && $S/evidence.sh && $S/cleanup.sh              # a Pi session: review, Pi folders, the new skill in the same and a new session
$S/launch.sh --fork --delay-ms 2500 && $S/drive.sh fork && $S/evidence.sh && $S/cleanup.sh
$S/launch.sh --fork --idle-ms 1000 && $S/drive.sh fallback && $S/evidence.sh && $S/cleanup.sh
$S/launch.sh && $S/drive.sh lists && $S/evidence.sh && $S/cleanup.sh   # adopt, registry, copy and restore, then Claude and Codex list the skill
```

```bash
$S/launch.sh && $S/doctor.sh && $S/drive.sh sources && $S/evidence.sh && $S/cleanup.sh         # skill sources from a local bare repo, offline
$S/launch.sh && $S/drive.sh sources-lists && $S/evidence.sh && $S/cleanup.sh                    # the same, and Claude and Codex list the source's skill
```

`drive.sh adopt` is the same without the two adapter launches (offline). It copies `~/.zcode/skills/paper-writing` into the scratch folder (`MISHU_PAPER_WRITING_SRC` overrides it; a fixture is used when it is absent), and when `MISHU_PAPER_WRITING_BACKUP` exists it proves the real folder is byte-identical to that backup before and after. `hook-probe.ts` measures whether the user's own Stop hook also runs under the Claude adapter (see `features/double-review.md`).

Helpers for hand driving: `call.sh METHOD PATH [JSON]` (saves request, status, body), `wait-status.sh ID STATUS [SECONDS]`, `wait-log.sh N [SECONDS]` (waits for N review log entries), `plan.sh REL CONTENT` (the fake agent writes `<library>/REL` in its next review; `plan.sh clear` makes it save nothing).

## Real mode

Gated by `MISHU_REAL_REVIEW=1`, so CI and `bun run test` never run it. Without it `launch.sh --real` and `real-review.sh claude|codex` exit 2.

```bash
$S/skill-folders.sh all                       # no quota, scratch HOME: which folders do Claude and Codex list skills from
$S/launch.sh --fork && $S/real-review.sh fake && $S/cleanup.sh        # rehearsal, no quota
export MISHU_REAL_REVIEW=1
$S/launch.sh --real --fork && $S/real-review.sh claude && $S/evidence.sh && $S/cleanup.sh   # 4 Claude turns
$S/launch.sh --real --fork && $S/real-review.sh codex && $S/evidence.sh && $S/cleanup.sh    # 4 Codex turns
```

See `features/agent-folders.md` and `features/real-agents.md`.

The one real source check, gated by `MISHU_VERIFY_REAL_SKILL_SOURCE=1` and needing no server: `$S/real-source.sh` clones `git@github.com:ying-selab/paper-auto-research.git` read only into a scratch folder with the user's own git setup (`MISHU_REAL_SKILL_SOURCE_URL` overrides the URL, for a machine where port 22 is closed), lists its three skills and their tools, and diffs the user's `~/.zcode/skills/paper-writing` before and after. It never reads the user's paper-auto-research checkout. See `features/sources.md`.

## Evidence

Evidence goes to `<main checkout>/.work/verify-evidence/skill-review/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`): every `call.sh` request, status and response, `drive-<mode>.txt`, and from `evidence.sh` the final settings, log, skill table, slot payload, a copy of the library and the provenance file, the snapshots kept before edits, `SUMMARY.md` and `checksums.txt` (not `server.log`, which the server still writes while it stops).

Proof standards:

- Use the public routes. The only inputs are HTTP calls, the library's files and the fake agent's plan file.
- Prove an action by its stored side effect as well: the library file contents, the provenance file, the session's `events.jsonl` (the review row present for inline, absent for fork).
- A real agent changes the means, not the contract: it must be asked to review through the same prompt. The fake agent stands in for it. The real adapters are covered by `skill-folders.sh` (which folders they read) and `real-review.sh` (see Real mode).
- Report what you could not reach with the command you tried.

## Cleanup

```bash
$S/cleanup.sh
```

Kills the recorded pid and its descendants (never by name), confirms the port is free, removes the scratch dir and keeps the evidence. Run it after every attempt, including failed ones. `cd <evidence> && shasum -a 256 -c checksums.txt` confirms the evidence survived.

## Helpers

`launch.sh`, `doctor.sh`, `drive.sh`, `evidence.sh`, `cleanup.sh`, `call.sh`, `wait-status.sh`, `wait-log.sh`, `plan.sh`, `skill-folders.sh` and `skills-seen.ts`, `real-review.sh`, `real-source.sh` and `real-source.ts`, `hook-probe.ts`, `breaks.ts` (hand breaks of the adopt, registry, copy and restore guards, one vitest file each); `lib.sh` is sourced by the others. `call.sh`, `wait-status.sh` and `cleanup.sh` are links to `scripts/verify/`, and the shared `scripts/verify/common.sh` (evidence root, free ports, the retry when a picked port is taken, process-tree stop) is sourced by `lib.sh`.
