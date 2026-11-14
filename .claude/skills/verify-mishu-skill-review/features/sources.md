# Skill sources

Mishu pulls skills from a git repository and never writes back. A source is a git URL, an optional branch and an optional subfolder (default `skills/`). Mishu keeps its own clone under `<data>/skill-sources/<name>/`, made by the user's own git (ssh agent, credential helper), and links each skill folder of the clone into the library, so Claude and Codex both load it.

## Sub-features

- `add` clones the repository, refuses a URL that carries a password or token, an option-like URL, a subfolder that leaves the repository, a duplicate name and a clone that fails (nothing is left behind). The clone's `remote.origin.pushurl` is set to an address that cannot work.
- `sync` runs `git fetch`, then a fast-forward (`merge --ff-only`) and nothing else, at server start, on the Sync button and every `sourceSyncHours` (default 6, 0 = never). A failed fetch keeps the links and shows the error until the next good sync.
- `state` is current, behind, ahead (local commits), diverged, dirty (a tracked file changed; untracked files such as a script's cache do not count), detached, missing or unreadable. A dirty, ahead or diverged clone is left alone. `reset` (only with `{"confirm": true}`) fetches, runs `reset --hard origin/<branch>` and `clean -fd` in Mishu's own clone.
- `link` adopts every folder with a `SKILL.md` in the subfolder. A skill removed upstream is unlinked. A name the user already has (a library folder, a link of theirs, or another source) is shown as a conflict and left alone. A folder that points outside the repository, or whose name is not a skill name, is listed as skipped.
- `read-only` makes a source skill user-owned with no auto-update whatever any registry says, refuses the auto-update switch, names it in the review prompt as read-only ("describe the change you would make in your reply"), refuses a fork review's write into it, and reverts an inline review's write. A pull waits for a running review and no review starts while a pull is applied.
- `requirements` lists the tools a source names (frontmatter `requires:`, a README Requirements section, commands in SKILL.md code) and whether each is on PATH. Mishu never installs them.
- `remove` unlinks the source's skills and deletes only `<data>/skill-sources/<name>/`.
- `pull-only guard`: `plugins/skill-review/src/git.ts` runs only clone, fetch, status, rev-parse, rev-list, symbolic-ref, `config --get core.sshCommand`, `merge --ff-only`, `reset --hard` and `clean -fd`. Anything else, `push` and `commit` included, throws before git starts.

## How to get to it (user POV)

- Settings > Skills > Skill sources: the add form, a card per source (URL, branch, last fetch, commit, behind and ahead, errors, skills, requirements) with Sync, Reset to remote and Remove, and the "Sync every N hours" field.
- `GET /api/skill-review/sources`, `POST /api/skill-review/sources {url, branch?, subfolder?, name?}`, `POST /api/skill-review/sources/sync`, `POST /api/skill-review/sources/<name>/sync`, `POST /api/skill-review/sources/<name>/reset {confirm: true}`, `DELETE /api/skill-review/sources/<name>`. The mutations answer only a request from this machine or a signed-in one.

## Driving it with curl helpers

Launch `$S/launch.sh`, `$S/doctor.sh`, then `$S/drive.sh sources` (offline; `sources-lists` also asks the real Claude and Codex adapters which skills they list). It builds a bare repository in the scratch folder (the harness commits and pushes there as "upstream"), adds it, and drives: both skills linked in the library, Claude's and Codex's folders; requirements; a token in the URL refused; Sync with an edited and a new skill; a skill removed upstream; a conflict with a skill of the user; a dirty clone (not touched, then Reset without and with the confirm); a diverged clone (not touched, upstream branch unmoved, Reset); a review that writes into a source skill anyway (proposed, clone clean, same commit and file, no commit the remote lacks); Remove (clone gone, user's skill and sentinel files intact). It diffs `~/code/paper-auto-research` (HEAD and `git status`, read only) and `~/.zcode/skills/paper-writing` against its backup before and after (`user-folders-*.txt` in the evidence).

`MISHU_VERIFY_REAL_SKILL_SOURCE=1 $S/real-source.sh` is the one real check: it clones `git@github.com:ying-selab/paper-auto-research.git` (override with `MISHU_REAL_SKILL_SOURCE_URL`) into a scratch folder with the user's own git setup, read only, through `SkillSources` itself, and lists the three skills and the tools they need. It needs no server and removes its scratch folder.

## Gotchas

- Git runs with `GIT_TERMINAL_PROMPT=0`, no askpass and ssh `BatchMode=yes` (added to the user's `core.sshCommand` or `GIT_SSH_COMMAND` when they set one), so a key that needs a passphrase prompt fails quickly instead of hanging. The agent must be loaded in `ssh-agent`, or the URL must be https with a stored credential (`gh auth setup-git`).
- On this Mac `github.com` resolves to an address whose port 22 times out, so the real check ran over https with the `gh` credential helper. The ssh attempt is in the run's notes.
- A script run from a source skill may leave untracked files (`__pycache__`). They do not block a pull. A pull that would overwrite one fails with git's message, and Reset clears it.
- Sync changes the working tree under a skill the agent may be reading. A pull waits while a review runs.
