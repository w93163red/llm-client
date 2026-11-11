# Permissions

When the agent wants to change a file it asks first. The client sees an approval request with its options and answers by option kind. Allowing completes the tool with a diff; rejecting fails it.

## Sub-features

- `perm-request` shows `permission.request` in the stream and status `needs-permission`.
- `perm-allow` answers `allow_once`; the tool ends `ok` true with a diff, and the turn goes idle.
- `perm-reject` answers `reject_once`; the tool ends `ok` false.
- `perm-bad-kind` refuses a kind the request did not offer with a 400, and an unknown request id with a 404.
- `perm-cancel` resolves a pending request as cancelled when the turn is cancelled.
- `perm-stop-crossing` answers a request that reaches the server after Stop as cancelled at once: no card appears, Stop ends the turn whether the agent then waits for the answer or not, and nothing stays pending.
- `perm-turn-end` resolves a request still pending when the agent ends the turn, as cancelled, before the idle status.

## How to get to it (user POV)

- Read `permission.request` frames from `GET /api/sessions/:id/events`.
- `POST /api/sessions/:id/permission` with `{"requestId","kind"}`.

## Driving it with curl helpers

Preconditions:

- A fresh session `$ID` created as in `sessions.md`.

- **Request.** Run `$S/call.sh POST /api/sessions/$ID/prompt '{"text":"edit notes"}'`, `$S/wait-status.sh $ID needs-permission`, then `$S/sse.sh $ID permissions-request 1`. The transcript has a `tool.start` for `Edit notes.txt` and a `permission.request` frame whose options read `allow_once`, `allow_always`, `reject_once`. Their `optionId`s (`opt-yes`, `opt-always`, `opt-no`) differ from the kinds on purpose.
- **Get the id.** `REQ=$(grep '^data: ' $MISHU_VERIFY_EVID/sse-permissions-request.txt | sed 's/^data: //' | jq -r 'select(.kind=="permission.request") | .requestId')`.
- **Bad answers.** `EXPECT=400 $S/call.sh POST /api/sessions/$ID/permission "{\"requestId\":\"$REQ\",\"kind\":\"reject_always\"}"` gives a message ending `offers no reject_always option`. `EXPECT=404 $S/call.sh POST /api/sessions/$ID/permission '{"requestId":"nope","kind":"allow_once"}'` gives `no pending permission request nope`. The status is still `needs-permission`.
- **Allow.** Run `$S/call.sh POST /api/sessions/$ID/permission "{\"requestId\":\"$REQ\",\"kind\":\"allow_once\"}"`, `$S/wait-status.sh $ID idle`, `$S/sse.sh $ID permissions-allow 1`. The transcript has `permission.resolved` with `"outcome":{"outcome":"selected","kind":"allow_once"}`, a `tool.update` with a `diff` content for `notes.txt` (`hello` to `hello world`), one `tool.end` with `"ok":true`, and the assistant text `Edited notes.txt`.
- **Reject.** In a new session `$ID2` repeat the request steps, answer `reject_once`, and capture `permissions-reject`. The `tool.end` has `"ok":false` and the assistant text is `Left notes.txt alone`.
- **Cancel.** In a third session send `edit`, wait for `needs-permission`, run `$S/call.sh POST /api/sessions/$ID3/cancel`, wait for `idle`, capture `permissions-cancel`. `permission.resolved` has `"outcome":{"outcome":"cancelled"}` and the final status has `"stopReason":"cancelled"`.
- **Stop that a request crosses (waiting agent).** In a fourth session `$ID4` send `ask after-stop wait`, wait about 0.5 s with `$S/sse.sh $ID4 crossing-live 1` until an `assistant.delta` frame shows the agent is waiting for Stop, run `$S/call.sh POST /api/sessions/$ID4/cancel`, then `$S/wait-status.sh $ID4 idle 5` and `$S/sse.sh $ID4 crossing-final 1`. The transcript has no `permission.request` frame and the last `status` frame has `"stopReason":"cancelled"`. The status never reads `needs-permission`.
- **Stop that a request crosses (agent that ends the turn).** Repeat in `$ID5` with `ask after-stop abandon`. Same result, and a following `pong` prompt runs to `end_turn` with status `running`, never `needs-permission`.
- **Turn ends with a request open.** In `$ID6` send `ask now abandon`. The agent asks and ends its turn without waiting. After `$S/wait-status.sh $ID6 idle 5` the transcript has a `permission.request`, then `permission.resolved` with `"outcome":{"outcome":"cancelled"}`, then the idle status. `POST /api/sessions/$ID6/permission` with that `requestId` gets 404.

## Gotchas

- Answer by `kind`, never by `optionId`. Ids differ per agent.
- A request id is valid only while it is pending. A second answer gets 404.
- The server never answers for the user. A pending request stays pending until someone answers or cancels.
