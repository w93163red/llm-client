# Search

A client asks `GET /api/search?q=` and gets matching sessions, grouped, with a snippet for each hit and the anchor of the event to open. English and Chinese both work, including a two-character Chinese query. The index is a disposable `search.db` in the data dir: it survives a restart, rebuilds from the event files when deleted, and forgets a session whose files are gone.

## Sub-features

- `search-english` finds a marker in a user or assistant message, case-insensitively, with the match wrapped in U+E000 and U+E001.
- `search-chinese-3` finds a three-character Chinese query through the FTS5 trigram index.
- `search-chinese-2` finds a two-character Chinese query through the `LIKE` fallback.
- `search-title` matches a session title and returns `titleSnippet`.
- `search-restart` finds the same hits after a restart, by catching up from the stored cursor.
- `search-rebuild` finds them again after `search.db` is deleted and the server restarts.
- `search-session-gone` stops returning a session whose files were removed.

## How to get to it (user POV)

- Rail Search button or Cmd+K in the web UI, which calls `GET /api/search?q=<text>`.
- Response: `{ indexing, groups: [{ sessionId, title, titleSnippet, hits: [{ seq, kind, ts, anchor, snippet }] }] }`. `indexing` is true while the startup catch-up still runs.

## Driving it with curl helpers

Preconditions:

- `launch.sh` and `doctor.sh` passed. `S` and `current.env` are loaded.

- **All at once.** Run `$S/search.sh`. It creates an English and a Chinese session with a unique marker, prints one `PASS` or `FAIL` line per check, and exits 1 when any failed. The checks run in this order: English, 3-character Chinese, 2-character Chinese, title, restart, delete `search.db` and restart, delete a session's files and restart.
- **By hand.** `$S/call.sh GET '/api/search?q=%E7%99%BB%E5%BD%95'` searches `登录`. Keep the numbered response files as proof.
- **Rebuild.** `MISHU_VERIFY_RM="search.db search.db-wal search.db-shm" $S/restart.sh` stops our server, removes those files from the data dir and starts a new one. Poll `GET /api/search` until `indexing` is false.
- **Delete a session.** `MISHU_VERIFY_RM="sessions/$ID.json sessions/$ID.events.jsonl" $S/restart.sh`. The server has no delete route on main yet, so the files go while the server is stopped; the results for `$ID` must be gone after the restart.
- **Proof.** Keep the evidence dir: the `call.sh` files for each search plus `server*.log`.

## Gotchas

- `MISHU_VERIFY_RM` is the one place these recipes touch the data dir. It lists paths relative to the data dir and only `restart.sh` honours it, while the server is stopped.
- A one-character query scans every row with `LIKE`, and a query shorter than three characters never uses the trigram index.
- Search results come from `user` and `assistant` final text, tool-call titles and session titles. Reasoning text, `*.delta` events and the review prompts the skill review sends are not indexed.
- `search.db` holds a copy of the transcript text. Deleting a session purges its rows on the next search.
