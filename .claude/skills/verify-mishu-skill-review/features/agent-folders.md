# Agent folders

A review writes into the app's skill library. Claude Code, Codex and Pi do not read that folder, so the plugin links each library skill into the folders they do read. This feature covers which folders those are and that the links appear, stay and go.

## Sub-features

- `folders-read` is the list of folders each real adapter loads skills from, measured with `skill-folders.sh`: Claude reads `~/.claude/skills` and `<cwd>/.claude/skills`; Codex reads `~/.agents/skills`, `$CODEX_HOME/skills`, `<cwd>/.agents/skills` and `<cwd>/.codex/skills`. Both follow a symlinked skill folder. Claude does not read `.agents` or `.codex`. Pi (`@earendil-works/pi-coding-agent`, read from its docs `skills.md` and its resource loader) reads `$PI_CODING_AGENT_DIR/skills` (default `~/.pi/agent/skills`), `<cwd>/.pi/skills`, `~/.agents/skills` and `<cwd>/.agents/skills`, and follows a symlink; a skill found twice by realpath is loaded once.
- `publish-pi` the default `publishTo` holds three folders: `$CLAUDE_CONFIG_DIR/skills`, `~/.agents/skills` and `$PI_CODING_AGENT_DIR/skills`. A stored `publishTo` that still holds exactly the first two (every user from before this folder existed) is moved to the three; a list the user changed is left alone. The settings screen shows each agent's own folders (`agentFolders` in the `skill-review` frame of `/api/events`) and whether any of them is in `publishTo`.
- `publish-link` makes `<folder>/<skill>` a symlink to `<library>/<skill>` for every library skill and every `publishTo` folder, after a review, on start and on a settings update.
- `publish-occupied` leaves a real folder, or a link to somewhere else, under the same name alone. `GET /api/skill-review/skills` then lists the folder in the row's `blockedIn`.
- `publish-unreadable` lists a folder that cannot be read in `unreadableIn` of every row, apart from `blockedIn`, and logs it.
- `publish-stale` removes a link of ours whose skill left the library, and never a link or folder it does not own.

## How to get to it (user POV)

- Settings > Skills shows "Loaded by agents from" and a note under a skill that is blocked in one folder.
- `GET` and `POST /api/skill-review/settings` (`publishTo`); `GET /api/skill-review/skills` (`blockedIn`, `unreadableIn`).

## Driving it with curl helpers

- `$S/skill-folders.sh all` plants uniquely named probe skills in every candidate folder under a scratch HOME (`<repo>/.scratch/skill-folders/home`) and in a scratch git project, asks both real adapters which skills a new session lists (`available_commands_update`, no model turn, no quota), prints one JSON line per agent and removes the probes. The adapters start with that scratch HOME, `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, and the script links only the login into it: `Library/Keychains` (where Claude keeps its login) and `.codex/auth.json`. It never reads or prints either file. Both adapters list their commands from the scratch HOME with no model turn, so the run uses no quota. Evidence: `folders-<timestamp>/seen.jsonl`.
- `$S/launch.sh --fork && $S/drive.sh basic`: the ownership block checks the links of a saved skill in the scratch folders.

## Gotchas

- The probes stay inside `<repo>/.scratch/skill-folders`; `skill-folders.sh cleanup` removes the folder and the two login links (the real keychain folder and `auth.json` stay). `MISHU_VERIFY_REAL_FOLDERS=1 skill-folders.sh all` is the explicit opt-in that plants into the real `~/.claude/skills`, `~/.agents/skills` and `~/.codex/skills` instead; use it only to confirm that the scratch HOME does not change what the adapters list. `test/verify-isolation.test.ts` fails when the script writes into the real folders without the opt-in.
- Codex prints a listed skill as `$name`.
- A skill that is not a directory with a `SKILL.md` is neither linked nor listed.
