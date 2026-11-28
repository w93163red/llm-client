# Import an existing agent session

A user brings a conversation that an agent already holds (started in the agent's own app or terminal) into Mishu. Mishu asks the agent for its list of sessions, shows the past conversation as a Mishu session when the user picks one, and sends the next prompt to the same native session, so the agent still remembers everything.

## Sub-features

- `import-list` is `GET /api/agents/:id/importable[?cwd=]`: the agent's own `session/list`, read across its pages, as `{agent, store, sessions:[{agentSessionId, cwd, title, updatedAt, messages, imported, recentlyActive}], truncated}`, newest first. `?cwd=` keeps one folder. `recentlyActive` is true for a session updated in the last 10 minutes (the owner may still be typing in it). `imported` is the Mishu session id once imported, else `null`. `store` is the folder the agent keeps its sessions in.
- `import-one` is `POST /api/sessions/import` with `{agent, agentSessionId, cwd, title?, updatedAt?}`: `201 {session, existing:false}`. The transcript holds the past conversation (user, assistant with the agent's message ids, tool start and end, one `running` and one `idle` status per turn) and ends with an `imported` event; `session.imported = {at, messages}`.
- `import-again` imports the same native session a second time, or twice at once: `200 {existing:true}` with the same Mishu session id, one session in `GET /api/sessions`, nothing added to the transcript.
- `import-continue` sends a prompt to the imported session; it goes to the same native session, so the agent still has the earlier history (also after a restart: the reload does not repeat the history and the session stays the one the list points at).
- `import-agent-file` leaves the agent's own file alone: importing and listing only read it; deleting the Mishu session keeps it and the session can be imported again as a new Mishu session.
- `import-rewind` rewinds an imported conversation: the preview of a message from before the import says its files are unavailable ("This message is from before the session was imported. ..."), a rewind with `files: restore` there is 400 with that sentence, `files: keep` forks and the agent keeps only the messages up to that point; a message sent after the import has a checkpoint again.
- `import-errors` answers in plain sentences: unknown agent 404, an agent without a list 502, a session the agent no longer has 404, a session it cannot load 502 ("could not load that session", no session left behind), a folder that is gone 400.
- `import-search` finds the imported text with global search.

## How to get to it (user POV)

- The new-session screen has "Import an earlier session": pick an agent, see its sessions, pick one. A folder's context menu has "Import sessions from this folder". A session already imported opens the existing Mishu session.

## Driving it with curl helpers

Preconditions:

- A run launched with the fake agent's list and fork switched on, which `launch.sh` records in `current.env` so `restart.sh` keeps them: `MISHU_FAKE_LIST=1 MISHU_FAKE_FORK=1 MISHU_FAKE_LIST_PAGE=2 $S/launch.sh`, then `$S/doctor.sh` all `ok`. `MISHU_FAKE_LIST_PAGE=2` makes the fake agent page its list with a cursor.

`$S/import.sh` runs every sub-feature as checks (about 75) and prints `PASS` or `FAIL` per check; it writes `import-summary.txt`, `list-*.json`, `events-*.jsonl` and `sse-*.txt` into the evidence dir and exits 1 on any `FAIL`. It seeds its own sessions, folders and restarts, and needs only `launch.sh`.

A session the user started in the agent's own app is played by a file in the fake agent's own store. `$S/seed-external.sh <id> <cwd> <updatedAt-iso> <user 1> <assistant 1> [<user 2> <assistant 2> ...]` writes `$MISHU_VERIFY_DATA/fake-agent/<id>.json` and prints its path. Message ids are `<id>-u<n>` and `<id>-a<n>` (n from 1). Environment: `SEED_TITLE=<title>` sets the agent's title (without it the agent titles the session with the first user text), `SEED_TOOL_TURN=<n>` adds a finished tool call `<id>-t<n>` (command `ls`, output `seed-listing.txt`) to turn n, `SEED_UNLOADABLE=<reason>` makes the agent fail to load it. The `<cwd>` must be a folder that exists, unless the check is the missing-folder error; use a folder under `$MISHU_VERIFY_SCRATCH`, not `/tmp` (the checkpoint store refuses `/tmp` and the home folder). Seed before the agent process first reads the folder or at any time: the fake agent re-reads its folder at every `session/list`. By hand:

- **List.** `$S/seed-external.sh ext-1 "$MISHU_VERIFY_SCRATCH/work/f" 2026-11-10T10:00:00.000Z 'Remember: the code word is PINEAPPLE-42.' 'Noted.'`, then `$S/call.sh GET /api/agents/fake/importable`.
- **Import.** `$S/call.sh POST /api/sessions/import '{"agent":"fake","agentSessionId":"ext-1","cwd":"<the folder>"}'` is 201; the same call again is 200.
- **Continue.** `$S/call.sh POST /api/sessions/$ID/prompt '{"text":"recall"}'`; the fake agent answers `recalled N: [1] <first user message> [2] ...`, which proves the agent has the earlier history.
- **No list.** `MISHU_VERIFY_UNSET=MISHU_FAKE_LIST $S/restart.sh`, then the list answers 502; run `$S/restart.sh` again to bring it back.

## Gotchas

- The fake agent writes its file only when it takes a prompt, and then it drops the seeded `title` and `updatedAt`: after the first continue the agent's list shows the file's modification time. Check the list before continuing.
- Checks on the list read from the agent. A session id the agent no longer has is 404; Mishu never keeps its own copy of the list.
- `recall` is a fake-agent prompt. A real agent is asked a question whose answer sits only in the earlier history.
- `$S/seed-external.sh` writes into the fake agent's store inside the scratch data dir and never into a real agent's home.
