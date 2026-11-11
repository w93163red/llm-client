# Sessions

A client creates a session for an agent in a folder, sees it in the list with its live status, learns when it finished since the user last looked, and finds it again after the server restarts.

## Sub-features

- `sessions-create` creates a session and returns it with status `idle`.
- `sessions-validate` refuses a bad body or an unknown agent with a 400 and the failing field.
- `sessions-list` lists sessions with record fields, `status` and `unseen`.
- `sessions-unseen` sets `unseen` when a turn ends and clears it with `POST /seen`.
- `sessions-persist` lists the same sessions as `closed` after a restart, with their events.
- `sessions-persist-orphan` keeps a session whose agent sent a tool call without `rawInput` listed after a restart, with its transcript.

## How to get to it (user POV)

- `POST /api/sessions` with `{"agent","cwd","title"?}`.
- `GET /api/sessions`.
- `POST /api/sessions/:id/seen`.

## Driving it with curl helpers

Preconditions:

- `launch.sh` and `doctor.sh` passed. `S` and `current.env` are loaded.

- **Create.** Run `$S/call.sh POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"verify"}'`. Status 201; the body has `status` `idle`, `agent` `fake`, `title` `verify`, `unseen` `false`. Keep the `id` as `$ID`: `ID=$($S/call.sh POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"verify"}' 2>/dev/null | jq -r .id)`.
- **Validate.** Run `EXPECT=400 $S/call.sh POST /api/sessions '{"agent":"fake","cwd":"relative"}'`. The body is `{"error":{"code":"bad-request","message":"cwd: must be an absolute path"}}`. Run `EXPECT=400 $S/call.sh POST /api/sessions '{"agent":"nobody","cwd":"/tmp"}'` for an unknown agent.
- **Missing session.** Run `EXPECT=404 $S/call.sh POST /api/sessions/nope/prompt '{"text":"hi"}'`. The body message is `no session nope`.
- **List.** Run `$S/call.sh GET /api/sessions`. `sessions` contains `$ID` with `status` `idle`.
- **Unseen.** Run `$S/call.sh POST /api/sessions/$ID/prompt '{"text":"pong"}'` and `$S/wait-status.sh $ID idle`. Then `$S/call.sh GET /api/sessions` shows `unseen` `true` for `$ID`. Run `$S/call.sh POST /api/sessions/$ID/seen`, then list again: `unseen` is `false`.
- **Stored view.** `jq . $MISHU_VERIFY_DATA/sessions/$ID.json` shows `finishedAt` and `unseen`, and `wc -l $MISHU_VERIFY_DATA/sessions/$ID.events.jsonl` is greater than 0.
- **Persist.** Run `$S/restart.sh`. It stops our server and starts a new one on the same port and data dir. Then `$S/call.sh GET /api/sessions` lists `$ID` with `status` `closed`, and `$S/sse.sh $ID persist 1` returns the same events as before the restart.
- **Persist an orphan tool.** Run `OID=$($S/call.sh POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"orphan"}' 2>/dev/null | jq -r .id)`, then `$S/call.sh POST /api/sessions/$OID/prompt '{"text":"orphan"}'` and `$S/wait-status.sh $OID idle`. The fake agent's tool call has no `rawInput`, so `sed -n 3p $MISHU_VERIFY_DATA/sessions/$OID.events.jsonl | jq -c '[.kind,has("rawInput")]'` prints `["tool.start",false]`. Run `$S/sse.sh $OID orphan-before 1`, then `$S/restart.sh`. Then `$S/call.sh GET /api/sessions` must list `$OID` with `status` `closed`, `$S/sse.sh $OID orphan-after 1` must carry the same `tool.start` and `tool.end` rows as `orphan-before`, and `grep -c skipped $MISHU_VERIFY_EVID/server-*.log` must print 0 for every log. Before the fix the session is missing from the list and the new server log reads `skipped .../$OID.json: ...events.jsonl:3: Invalid input: expected nonoptional, received undefined`.
- **Proof.** Keep the numbered request, status and response files for create, list before and after `seen`, the two stored files copied with `cp $MISHU_VERIFY_DATA/sessions/$ID.* $MISHU_VERIFY_EVID/`, and the same for `$OID` plus `sse-orphan-before.txt` and `sse-orphan-after.txt`.

## Gotchas

- `unseen` is true only after a turn ended or failed. A new session is not unseen.
- `status` is the live state. After a restart every session is `closed` until the next prompt.
- The `cwd` must be an absolute path. The fake agent does not check that it exists.
