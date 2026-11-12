# Agent folders

A review writes into the app's skill library. Claude Code and Codex do not read that folder, so the plugin links each library skill into the folders they do read. This feature covers which folders those are and that the links appear, stay and go.

## Sub-features

- `folders-read` is the list of folders each real adapter loads skills from, measured with `skill-folders.sh`: Claude reads `~/.claude/skills` and `<cwd>/.claude/skills`; Codex reads `~/.agents/skills`, `$CODEX_HOME/skills`, `<cwd>/.agents/skills` and `<cwd>/.codex/skills`. Both follow a symlinked skill folder. Claude does not read `.agents` or `.codex`.
- `publish-link` makes `<folder>/<skill>` a symlink to `<library>/<skill>` for every library skill and every `publishTo` folder, after a review, on start and on a settings update.
- `publish-occupied` leaves a real folder, or a link to somewhere else, under the same name alone. `GET /api/skill-review/skills` then lists the folder in the row's `blockedIn`.
- `publish-unreadable` lists a folder that cannot be read in `unreadableIn` of every row, apart from `blockedIn`, and logs it.
- `publish-stale` removes a link of ours whose skill left the library, and never a link or folder it does not own.

## How to get to it (user POV)

- Settings > Skills shows "Loaded by agents from" and a note under a skill that is blocked in one folder.
- `GET` and `POST /api/skill-review/settings` (`publishTo`); `GET /api/skill-review/skills` (`blockedIn`, `unreadableIn`).

## Driving it with curl helpers

- `$S/skill-folders.sh all` plants uniquely named probe skills in every candidate folder under the user's real home and in a scratch git project, asks both real adapters which skills a new session lists (`available_commands_update`, no model turn, no quota), prints one JSON line per agent and removes the probes. Evidence: `folders-<timestamp>/seen.jsonl`.
- `$S/launch.sh --fork && $S/drive.sh basic`: the ownership block checks the links of a saved skill in the scratch folders.

## Gotchas

- The probes run in the user's real `~/.claude/skills`, `~/.agents/skills` and `~/.codex/skills` for a few seconds. `skill-folders.sh cleanup` removes them if the run was killed.
- Codex prints a listed skill as `$name`.
- A skill that is not a directory with a `SKILL.md` is neither linked nor listed.
