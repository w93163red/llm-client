# Composer files and completion

In the composer a user attaches a PDF, mentions a file of the session folder with `@`, and completes an agent command with `/`. The server stores a PDF by the sha256 of its bytes (the same store as images, 25 MiB cap, `%PDF-` sniffed) and hands it to the agent as an ACP `resource_link` to the stored file. It lists the files of a folder for `@` (git-ignored files left out), turns each mention of a prompt into a `resource_link` to the real file, and refuses a mention that leaves the folder. It keeps the commands an agent announced and serves the latest list per agent.

## Sub-features

- `pdf-upload` stores a PDF by its hash and answers `{id, mimeType: 'application/pdf', bytes}`. The same bytes are one file under `<data>/attachments/<sha>.pdf`, and `GET /api/attachments/:id` returns them as `application/pdf`.
- `pdf-sniff` refuses PNG bytes, text bytes and an empty body declared as a PDF, and a PDF declared as `image/png`, each with 400.
- `pdf-cap` refuses a body of one byte over 25 MiB (26214400) with 400 and stores one byte under it.
- `pdf-send` takes `{text, files: [{id, name}]}`. The fake agent says `link <name> <bytes> bytes sha256 <sha>`, which it can only do by opening the file the `resource_link` names. The user event has `files[0]` with the name and the id, and neither the SSE frames nor the event log hold PDF bytes. An id the server never stored is 400.
- `pdf-replay` restarts the server twice and loads the session: the file-bearing user event is the same and appears once, and the load adds no user event. Deleting a session removes its PDF unless another session uses it.
- `file-list` (`GET /api/files?cwd=&q=&limit=`) lists tracked and untracked files of a git folder and never the ignored ones, never a symlink that points outside the folder, ranks `q=ment` with `mention.txt` first, caps with `limit` and `truncated: true`, walks a folder that is not a git repo (skipping `node_modules` and dot folders), answers 400 for a relative or missing `cwd` and 404 for a folder that does not exist.
- `file-auth` gives `/api/files` the same answer as `/api/folders` for a forwarded, foreign-Origin or foreign-Host request (403 on loopback), and `headless.sh` checks 401 without a sign-in and 200 with one.
- `mention-send` takes `{text, mentions: ['mention.txt']}`. The agent prints `first line: Mishu mention fixture`, and the user event keeps `@mention.txt` in the text and has `mentions`.
- `mention-escape` answers 400 for `../x`, `/etc/hosts`, `a/../../x`, a symlink file and a path through a symlinked folder that point outside, a missing file and a directory, and writes no event for any of them.
- `commands` shows the `commands` event right after `session/new` (`review` with hint `what to review`, `init`, `compact`), the same list from `GET /api/agents/fake/commands`, the refreshed list (`ship`, `status`) after the prompt `refresh commands`, the route answering the latest list before and after a load, 404 for an unknown agent, and no `commands` event when the server runs without `MISHU_FAKE_COMMANDS`.

## How to get to it (user POV)

- Attach or drop a PDF in the composer, type `@` and pick a file, or type `/` as the first character and pick a command.
- The routes behind them: `POST /api/attachments`, `POST /api/sessions/:id/prompt` with `files` and `mentions`, `GET /api/files`, `GET /api/agents/:id/commands`.

## Driving it with curl helpers

Preconditions: `S=.claude/skills/verify-mishu-server/scripts`, and a run from `MISHU_FAKE_COMMANDS=1 $S/launch.sh` with `$S/doctor.sh` passing. The fake agent announces commands only with that variable. `launch.sh` records it in `current.env`, so `restart.sh` keeps it.

- **Fake agent.** `$S/composer-files.sh` runs every sub-feature, prints one `PASS` or `FAIL` per check to `composer-files-summary.txt`, and exits 1 on a failure (about 40 s). It builds its own PDFs with `make-pdf.ts` (`node $S/make-pdf.ts OUT LINE...`), its scratch git repo with `.gitignore` (`ignored.txt`, `build/`), a tracked `src/a.txt`, an untracked `notes.txt`, `docs/environment-notes.md`, `mention.txt` and the symlinks, and a non-git folder under `$TMPDIR` that it removes at the end.
- **The server without commands.** The script runs `MISHU_VERIFY_UNSET=MISHU_FAKE_COMMANDS $S/restart.sh` to start one server without the variable, checks a new session has no `commands` event, and restarts normally.
- **Real agents, once each.** `real-composer-files.sh AGENT` creates a session in a scratch git repo with `mention.txt`, uploads a PDF, sends one prompt (`Two files are attached to this message. Read both. Quote the line of mention.txt that has the word ZINNIA, and quote the sentence of the PDF that has the word MARIGOLD.`, plus `@mention.txt`, the PDF as a file and `mentions: ['mention.txt']`), answers every permission request with `allow_once` through the API, and passes only when the last assistant message holds `ZINNIA-9083` and `MARIGOLD-4417`, no `error` event was written and the turn ended `end_turn`. `real-composer-files-AGENT.txt` records each permission request (title and tool call id), each tool call the agent made (title, kind, rawInput) and the final text; the events are in `composer-AGENT.jsonl`.
  - Claude: `MISHU_VERIFY_REAL_AGENTS=1 $S/launch.sh`, then `MISHU_REAL_CLAUDE=1 $S/real-composer-files.sh claude`.
  - Codex: `MISHU_VERIFY_REAL_AGENTS=1 CODEX_CONFIG='{"model":"gpt-6-luna","model_reasoning_effort":"low"}' $S/launch.sh`, then `MISHU_REAL_CODEX=1 $S/real-composer-files.sh codex`.
  - OpenCode: `MISHU_VERIFY_REAL_AGENTS=1 $S/launch.sh`, then `MISHU_REAL_OPENCODE=1 $S/real-composer-files.sh opencode`.
  - Pi: `$S/launch.sh` (no `MISHU_VERIFY_REAL_AGENTS`), then `MISHU_REAL_PI=1 $S/real-composer-files.sh pi`. The script copies `models.json` and `settings.json` (never `auth.json`) from `${MISHU_PI_CONFIG_FROM:-~/.pi/agent}` into `<scratch>/home/.pi/agent`, which is the server's `PI_CODING_AGENT_DIR`, so Pi's sessions and files stay in the scratch folder and `~/.pi/agent` is only read.
  - An agent that is not installed prints `SKIP` and exits 0. Run `$S/cleanup.sh` between agents.
- **Offline rehearsal.** `$S/real-composer-files.sh fake` runs the same code against the fake agent. The fake agent cannot read a PDF, so its checks are the fake's own `link` lines (name, bytes, sha256 of the PDF; first line of `mention.txt`) in place of the two quotes, and it adds a turn `ask now wait` to prove the permission loop answers a request through the API.
- **Evidence.** `composer-files-summary.txt`, `pdf-send.jsonl`, `pdf-restart-1.jsonl`, `pdf-restart-2.jsonl`, `mention-send.jsonl`, `commands-*.json`, `upload-NN.*`, `real-composer-files-*.txt`, `composer-*.jsonl`.

## Gotchas

- The file list is cached for 3 s per folder, so create the files first and list afterwards.
- A symlink that points outside the folder appears in `git ls-files` but not in the answer: the list leaves out what a mention would refuse.
- A folder under this repo is inside a git repo, so the fallback walk needs a folder outside any repo; the script makes one under `$TMPDIR`.
- `GET /api/agents/:id/commands` reads the newest sessions of that agent, so a check of "the latest list" must not touch another session of the agent in between.
- A real agent in a default mode may ask before it reads the stored PDF (it lies outside the session folder). The script answers `allow_once` and counts the requests; the check that matters is the final text.
