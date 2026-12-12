# Adopted skills

A skill folder that already lives elsewhere (the user's `paper-writing`, kept in a folder of their own) joins the app's library as a link to the real folder. Nothing is moved or copied. The app links it into every agent home, so Claude Code and Codex both load it. Reviews may edit it, and the whole folder is copied first so an edit can be undone.

## Sub-features

- `adopt` makes `<library>/<name>` a link to the real folder, answers a row with `adoptedFrom` (the real path), refuses a relative path, a folder with no `SKILL.md`, a name that is not kebab-case, a folder inside the library or holding it, and a name taken by a different skill. Adopting the same folder again changes nothing.
- `publish-same-folder` counts a link or folder in an agent home that already resolves to the same real folder as linked, not as blocked, and never removes it. A different skill of the same name is blocked and left alone.
- `registry` reads the user's own ownership registry (`userRegistry` in settings, a JSON file of `{created_by, auto_update}` per skill). Its entries win over the app's switch. A skill in no registry stays read-only. The file is read again at every review and never written.
- `snapshot` copies the adopted folder to `<data>/skill-snapshots/<skill>/<timestamp>/skill` before a review that may edit it (`agent` owner, or `user` with auto-update). One copy per session and skill. A copy of a skill the review left alone is dropped. If the copy fails, the review does not run.
- `restore` puts the folder back as the copy had it, removes files the review added, and first takes a `before-restore` copy so the restore can be undone. It is refused while a review runs.
- `writing-session` marks a session as academic writing (a `.tex` or `.bib` edit, a tool call that names `writingSkill`, or `/paper-writing` typed by the user). The review prompt then says that the skill owns prose, voice and venue lessons and to edit it in place.
- `release` removes the library link only, and the links the app made in the agent homes. The folder and the user's own links stay.

## How to get to it (user POV)

- Settings > Skills: "Adopt a skill folder" (path and optional name), the table shows `Adopted from <real path>` with "Stop using", "Set in your registry" for a skill the registry sets, and "Copies kept before edits" with Restore. The registry path and the writing skill name are rows of the Self-improvement block.
- `POST /api/skill-review/adopt {path, name?}`, `DELETE /api/skill-review/adopted/<name>`, `GET /api/skill-review/snapshots`, `POST /api/skill-review/snapshots/restore {skill, id}`.

## Driving it with curl helpers

Launch `$S/launch.sh`, then `$S/drive.sh adopt` (offline) or `$S/drive.sh lists` (also asks the real Claude and Codex adapters which skills they list, no model turn, needs `bunx` and the login links).

- `adopt` makes a copy of `~/.zcode/skills/paper-writing` (override with `MISHU_PAPER_WRITING_SRC`; a small fixture is used when it is absent) under the run's scratch folder, writes a registry into the scratch HOME, adopts the copy, drives a `.tex` session to a patched review, checks the copy against a pristine copy with `diff -r`, restores and diffs again, drives a skill that is in no registry (proposed, folder unchanged, no copy kept), and releases it.
- The real folder is only read. When `MISHU_PAPER_WRITING_BACKUP` (default `<main checkout>/.work/skill-backups/paper-writing-20261113`) exists, the run diffs the real folder against it before and after and fails on any difference. The diffs are `real-paper-writing-diff-before.txt` and `-after.txt` in the evidence.
- `lists` adds `agents-seen.jsonl`: Claude lists `paper-writing`, Codex lists `$paper-writing`.

## Gotchas

- A tool path that goes through a symlinked prefix (macOS `/var` is `/private/var`) is not matched to the real folder of an adopted skill, so a write there does not reset the tool-call count. The agent-home links and the library path are matched as written.
- Codex only reads `~/.agents/skills` (and the project and admin folders), never `~/.codex/skills`. Claude only reads `~/.claude/skills` and the project folder.
- `skills-seen.ts` needs the scratch HOME to hold the login links; `lists` creates them (`Library/Keychains` and `.codex/auth.json`) and never reads them.
- Restoring a folder that holds a `.git` copies it too. There is no size cap on a copy.
